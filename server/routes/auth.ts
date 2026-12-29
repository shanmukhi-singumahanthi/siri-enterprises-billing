import { Router } from 'express';
import { and, asc, eq, gt, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { companySettings, passwordResetTokens, users } from '../db/schema.js';
import { env } from '../config/env.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import {
  invalidateOwnerCache,
  requireAdmin,
  requireOwner,
  resolveOwnerFromRequest,
} from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import {
  generateSecureToken,
  hashPassword,
  hashToken,
  safeCompareStrings,
  verifyPassword,
} from '../utils/crypto.js';
import { clearSessionCookie, setSessionCookie, signSessionToken } from '../utils/jwt.js';
import { getClientIp, recordAuditLog } from '../utils/audit.js';
import { sendPasswordResetEmail } from '../utils/mailer.js';
import { SIRI_COMPANY_DEFAULTS, type AuthorizedRole, type OwnerUser } from '../../shared/types.js';

const AUTHORIZED_ROLES: AuthorizedRole[] = ['ADMIN', 'OWNER'];

export const authRouter = Router();

const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long')
  .max(128, 'Password is too long')
  .regex(/[A-Z]/, 'Password must include at least one uppercase letter')
  .regex(/[a-z]/, 'Password must include at least one lowercase letter')
  .regex(/[0-9]/, 'Password must include at least one number');

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const setupOwnerSchema = z.object({
  fullName: z.string().trim().min(2, 'Owner name is required').max(150),
  email: z.string().trim().email('Please enter a valid email address').max(255),
  password: strongPasswordSchema,
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: strongPasswordSchema,
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, 'Invalid or missing reset token'),
  newPassword: strongPasswordSchema,
});

const recoveryKeyResetSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  recoveryKey: z.string().trim().min(8, 'Recovery key is required'),
  newPassword: strongPasswordSchema,
});

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 12,
  message: 'Too many login attempts. Please wait 15 minutes before trying again.',
});

const resetLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  message: 'Too many password recovery attempts. Please try again later.',
});

const passwordChangeLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: 'Too many password change attempts. Please wait 15 minutes and try again.',
});

// Precomputed dummy bcrypt hash (12 rounds) to neutralize email timing enumeration
const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO7H4Q4H8K9hV/4G3r1vK.wR9Y5xK8eOe';

function toAuthorizedRole(role: string): AuthorizedRole {
  return role === 'ADMIN' ? 'ADMIN' : 'OWNER';
}

function serializeOwner(row: {
  id: string;
  fullName: string;
  email: string;
  role: string;
  lastLoginAt: Date | null;
  passwordChangedAt: Date | null;
  createdAt: Date;
}): OwnerUser {
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    role: toAuthorizedRole(row.role),
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    passwordChangedAt: row.passwordChangedAt ? row.passwordChangedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * GET /api/auth/status
 * Public minimal status endpoint (exposes NO business/financial data).
 */
authRouter.get(
  '/status',
  asyncHandler(async (req, res) => {
    const db = getDb();

    const [ownerRows, settingsRows] = await Promise.all([
      db.select({ id: users.id }).from(users).where(inArray(users.role, AUTHORIZED_ROLES)).limit(1),
      db
        .select({
          companyName: companySettings.companyName,
          tagline: companySettings.tagline,
          logoUrl: companySettings.logoUrl,
        })
        .from(companySettings)
        .limit(1),
    ]);

    const authenticatedOwner = await resolveOwnerFromRequest(req);
    const branding = settingsRows[0];

    res.json({
      ownerConfigured: ownerRows.length > 0,
      authenticated: Boolean(authenticatedOwner),
      user: authenticatedOwner ? serializeOwner(authenticatedOwner) : null,
      companyName: branding?.companyName || SIRI_COMPANY_DEFAULTS.companyName,
      tagline: branding?.tagline || SIRI_COMPANY_DEFAULTS.tagline,
      logoUrl: branding?.logoUrl || null,
      recoveryKeyEnabled: Boolean(env.OWNER_RECOVERY_KEY && env.OWNER_RECOVERY_KEY.length >= 8),
    });
  })
);

/**
 * POST /api/auth/setup
 * One-time Single-Owner account setup. Permanently locked once an Owner exists.
 */
authRouter.post(
  '/setup',
  resetLimiter,
  asyncHandler(async (req, res) => {
    const data = setupOwnerSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();
    const db = getDb();

    const createdOwner = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.role, AUTHORIZED_ROLES))
        .limit(1);

      if (existing.length > 0) {
        throw new AppError(
          403,
          'Authorized accounts are already configured. Public registration is disabled.',
          'OWNER_ALREADY_EXISTS'
        );
      }

      const passwordHash = await hashPassword(data.password);
      const now = new Date();

      const [owner] = await tx
        .insert(users)
        .values({
          fullName: data.fullName,
          email: normalizedEmail,
          passwordHash,
          role: 'OWNER',
          isActive: true,
          lastLoginAt: now,
          passwordChangedAt: now,
        })
        .returning();

      // Ensure SIRI ENTERPRISES company_settings record exists
      const existingSettings = await tx.select({ id: companySettings.id }).from(companySettings).limit(1);
      if (existingSettings.length === 0) {
        await tx.insert(companySettings).values({
          companyName: SIRI_COMPANY_DEFAULTS.companyName,
          tagline: SIRI_COMPANY_DEFAULTS.tagline,
          partnerBrand: SIRI_COMPANY_DEFAULTS.partnerBrand,
          ownerName: data.fullName,
          businessCategory: SIRI_COMPANY_DEFAULTS.businessCategory,
          addressLine1: SIRI_COMPANY_DEFAULTS.addressLine1,
          city: SIRI_COMPANY_DEFAULTS.city,
          district: SIRI_COMPANY_DEFAULTS.district,
          state: SIRI_COMPANY_DEFAULTS.state,
          stateCode: SIRI_COMPANY_DEFAULTS.stateCode,
          pincode: SIRI_COMPANY_DEFAULTS.pincode,
          country: SIRI_COMPANY_DEFAULTS.country,
          phonePrimary: SIRI_COMPANY_DEFAULTS.phonePrimary,
          phoneSecondary: SIRI_COMPANY_DEFAULTS.phoneSecondary,
          emailPrimary: SIRI_COMPANY_DEFAULTS.emailPrimary,
          emailSecondary: SIRI_COMPANY_DEFAULTS.emailSecondary,
          gstin: SIRI_COMPANY_DEFAULTS.gstin,
          msmeNumber: SIRI_COMPANY_DEFAULTS.msmeNumber,
          invoicePrefix: SIRI_COMPANY_DEFAULTS.invoicePrefix,
          invoiceNumberFormat: SIRI_COMPANY_DEFAULTS.invoiceNumberFormat,
          defaultPaymentTerms: SIRI_COMPANY_DEFAULTS.defaultPaymentTerms,
          defaultGstRate: SIRI_COMPANY_DEFAULTS.defaultGstRate,
          defaultLowStockThreshold: SIRI_COMPANY_DEFAULTS.defaultLowStockThreshold,
          invoiceDeclaration: SIRI_COMPANY_DEFAULTS.invoiceDeclaration,
          invoiceTerms: SIRI_COMPANY_DEFAULTS.invoiceTerms,
          availableUnits: [...SIRI_COMPANY_DEFAULTS.availableUnits],
          gstRates: [...SIRI_COMPANY_DEFAULTS.gstRates],
        });
      }

      return owner;
    });

    const token = signSessionToken({
      sub: createdOwner.id,
      email: createdOwner.email,
      role: 'OWNER',
    });
    setSessionCookie(res, token);

    await recordAuditLog({
      userId: createdOwner.id,
      action: 'AUTH_OWNER_SETUP',
      entityType: 'USER',
      entityId: createdOwner.id,
      details: { email: createdOwner.email },
      req,
    });

    res.status(201).json({
      message: 'Owner account created successfully.',
      user: serializeOwner(createdOwner),
    });
  })
);

/**
 * POST /api/auth/login
 * Authenticates an authorized account (ADMIN or OWNER) and sets an HTTP-only session cookie.
 */
authRouter.post(
  '/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const data = loginSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();
    const db = getDb();

    const rows = await db
      .select()
      .from(users)
      .where(and(eq(users.email, normalizedEmail), inArray(users.role, AUTHORIZED_ROLES)))
      .limit(1);

    const account = rows[0];
    if (!account || !account.isActive) {
      await verifyPassword(data.password, DUMMY_BCRYPT_HASH).catch(() => false);
      await recordAuditLog({
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'USER',
        details: { email: normalizedEmail, reason: account ? 'account_inactive' : 'invalid_email' },
        req,
      });
      throw new AppError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    const validPassword = await verifyPassword(data.password, account.passwordHash);
    if (!validPassword) {
      await recordAuditLog({
        userId: account.id,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'USER',
        entityId: account.id,
        details: { email: normalizedEmail, role: account.role, reason: 'invalid_password' },
        req,
      });
      throw new AppError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    const now = new Date();
    const [updatedAccount] = await db
      .update(users)
      .set({ lastLoginAt: now, updatedAt: now })
      .where(eq(users.id, account.id))
      .returning();

    const accountRole = toAuthorizedRole(updatedAccount.role);
    const token = signSessionToken({
      sub: updatedAccount.id,
      email: updatedAccount.email,
      role: accountRole,
    });
    invalidateOwnerCache(updatedAccount.id);
    setSessionCookie(res, token);

    await recordAuditLog({
      userId: updatedAccount.id,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'USER',
      entityId: updatedAccount.id,
      details: { role: accountRole },
      req,
    });

    res.json({
      message: 'Signed in successfully.',
      user: serializeOwner(updatedAccount),
    });
  })
);

/**
 * POST /api/auth/logout
 */
authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const account = await resolveOwnerFromRequest(req);
    if (account) {
      invalidateOwnerCache(account.id);
    }
    clearSessionCookie(res);

    if (account) {
      await recordAuditLog({
        userId: account.id,
        action: 'AUTH_LOGOUT',
        entityType: 'USER',
        entityId: account.id,
        details: { role: account.role },
        req,
      });
    }

    res.json({ message: 'Signed out successfully.' });
  })
);

/**
 * GET /api/auth/me
 * Protected route returning authenticated Owner profile.
 */
authRouter.get('/me', requireOwner, (req, res) => {
  res.json({ user: serializeOwner(req.owner!) });
});

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(150),
  email: z.string().trim().email('Valid email address is required').max(255),
});

/**
 * PUT /api/auth/profile
 * Protected route allowing the authenticated Owner to update their name & login/reset email.
 */
authRouter.put(
  '/profile',
  requireOwner,
  asyncHandler(async (req, res) => {
    const data = updateProfileSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();
    const db = getDb();
    const now = new Date();

    const existingEmail = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);
    if (existingEmail[0] && existingEmail[0].id !== req.owner!.id) {
      throw new AppError(
        409,
        'That email address is already assigned to another authorized account.',
        'EMAIL_IN_USE'
      );
    }

    const [updated] = await db
      .update(users)
      .set({
        fullName: data.fullName,
        email: normalizedEmail,
        updatedAt: now,
      })
      .where(eq(users.id, req.owner!.id))
      .returning();

    if (!updated) {
      throw new AppError(404, 'Account not found.', 'NOT_FOUND');
    }

    const accountRole = toAuthorizedRole(updated.role);
    const token = signSessionToken({
      sub: updated.id,
      email: updated.email,
      role: accountRole,
    });
    invalidateOwnerCache(updated.id);
    setSessionCookie(res, token);

    await recordAuditLog({
      userId: updated.id,
      action: 'AUTH_PROFILE_UPDATED',
      entityType: 'USER',
      entityId: updated.id,
      details: { role: accountRole, previousEmail: req.owner!.email, newEmail: updated.email },
      req,
    });

    res.json({
      message: 'Account profile & login email updated successfully.',
      user: serializeOwner(updated),
    });
  })
);

/**
 * POST /api/auth/change-password
 * Protected route allowing the Owner to change their password and refresh their session.
 */
authRouter.post(
  '/change-password',
  requireOwner,
  passwordChangeLimiter,
  asyncHandler(async (req, res) => {
    const data = changePasswordSchema.parse(req.body);
    const db = getDb();

    const [owner] = await db
      .select()
      .from(users)
      .where(eq(users.id, req.owner!.id))
      .limit(1);

    if (!owner) {
      throw new AppError(404, 'Owner account not found.', 'NOT_FOUND');
    }

    const validCurrent = await verifyPassword(data.currentPassword, owner.passwordHash);
    if (!validCurrent) {
      throw new AppError(400, 'Current password is incorrect.', 'INVALID_CURRENT_PASSWORD');
    }

    if (data.currentPassword === data.newPassword) {
      throw new AppError(
        400,
        'New password must be different from your current password.',
        'SAME_PASSWORD'
      );
    }

    const newHash = await hashPassword(data.newPassword);
    const now = new Date();

    await db
      .update(users)
      .set({
        passwordHash: newHash,
        passwordChangedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, owner.id));

    // Issue a fresh session token so the current device stays logged in while older sessions for this user are revoked
    const accountRole = toAuthorizedRole(owner.role);
    const token = signSessionToken({
      sub: owner.id,
      email: owner.email,
      role: accountRole,
    });
    invalidateOwnerCache(owner.id);
    setSessionCookie(res, token);

    await recordAuditLog({
      userId: owner.id,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: owner.id,
      details: { role: accountRole },
      req,
    });

    res.json({ message: 'Password updated successfully.' });
  })
);

/**
 * POST /api/auth/forgot-password
 * Generates a single-use SHA-256 hashed reset token (30-min TTL) and dispatches email.
 */
authRouter.post(
  '/forgot-password',
  resetLimiter,
  asyncHandler(async (req, res) => {
    const data = forgotPasswordSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();
    const db = getDb();

    const genericMessage =
      'If the entered email matches an authorized SIRI ENTERPRISES account, password reset instructions have been sent.';

    const [owner] = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.email, normalizedEmail),
          inArray(users.role, AUTHORIZED_ROLES),
          eq(users.isActive, true)
        )
      )
      .limit(1);

    if (!owner) {
      res.json({ message: genericMessage });
      return;
    }

    const rawToken = generateSecureToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

    await db.transaction(async (tx) => {
      // Invalidate any previous unused reset tokens for this owner
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(
          and(eq(passwordResetTokens.userId, owner.id), isNull(passwordResetTokens.usedAt))
        );

      await tx.insert(passwordResetTokens).values({
        userId: owner.id,
        tokenHash,
        expiresAt,
        ipAddress: getClientIp(req),
      });
    });

    const delivery = await sendPasswordResetEmail(owner.email, owner.fullName, rawToken);

    await recordAuditLog({
      userId: owner.id,
      action: 'AUTH_PASSWORD_RESET_REQUESTED',
      entityType: 'USER',
      entityId: owner.id,
      details: { sentViaEmail: delivery.sentViaEmail },
      req,
    });

    res.json({
      message: genericMessage,
      ...(env.NODE_ENV !== 'production' && delivery.devResetUrl
        ? { devNotice: 'SMTP not configured in development. Check server console for the reset link.' }
        : {}),
    });
  })
);

/**
 * POST /api/auth/reset-password
 * Resets the Owner password using a valid, unexpired, single-use reset token.
 */
authRouter.post(
  '/reset-password',
  resetLimiter,
  asyncHandler(async (req, res) => {
    const data = resetPasswordSchema.parse(req.body);
    const tokenHash = hashToken(data.token);
    const db = getDb();
    const now = new Date();

    const resetUserId = await db.transaction(async (tx) => {
      const [tokenRow] = await tx
        .select()
        .from(passwordResetTokens)
        .where(
          and(
            eq(passwordResetTokens.tokenHash, tokenHash),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, now)
          )
        )
        .limit(1);

      if (!tokenRow) {
        throw new AppError(
          400,
          'This password reset link is invalid or has expired. Please request a new one.',
          'INVALID_RESET_TOKEN'
        );
      }

      const newHash = await hashPassword(data.newPassword);

      await tx
        .update(users)
        .set({
          passwordHash: newHash,
          passwordChangedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, tokenRow.userId));

      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(eq(passwordResetTokens.id, tokenRow.id));

      return tokenRow.userId;
    });

    invalidateOwnerCache(resetUserId);
    clearSessionCookie(res);

    await recordAuditLog({
      userId: resetUserId,
      action: 'AUTH_PASSWORD_RESET_COMPLETED',
      entityType: 'USER',
      entityId: resetUserId,
      req,
    });

    res.json({
      message: 'Your password has been reset successfully. Please sign in with your new password.',
    });
  })
);

/**
 * POST /api/auth/recover-with-key
 * Emergency account recovery using OWNER_RECOVERY_KEY configured in server environment variables.
 */
authRouter.post(
  '/recover-with-key',
  resetLimiter,
  asyncHandler(async (req, res) => {
    if (!env.OWNER_RECOVERY_KEY || env.OWNER_RECOVERY_KEY.length < 8) {
      throw new AppError(
        400,
        'Emergency recovery key is not configured on the server.',
        'RECOVERY_KEY_DISABLED'
      );
    }

    const data = recoveryKeyResetSchema.parse(req.body);
    if (!safeCompareStrings(data.recoveryKey, env.OWNER_RECOVERY_KEY)) {
      throw new AppError(401, 'Invalid recovery key or authorized email.', 'INVALID_RECOVERY_KEY');
    }

    const db = getDb();
    const normalizedEmail = data.email.toLowerCase();
    const [account] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, normalizedEmail), inArray(users.role, AUTHORIZED_ROLES)))
      .limit(1);

    if (!account) {
      throw new AppError(401, 'Invalid recovery key or authorized email.', 'INVALID_RECOVERY_KEY');
    }

    const now = new Date();
    const newHash = await hashPassword(data.newPassword);

    await db
      .update(users)
      .set({
        passwordHash: newHash,
        passwordChangedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, account.id));

    invalidateOwnerCache(account.id);
    clearSessionCookie(res);

    await recordAuditLog({
      userId: account.id,
      action: 'AUTH_RECOVERY_KEY_RESET',
      entityType: 'USER',
      entityId: account.id,
      details: { role: account.role },
      req,
    });

    res.json({
      message: 'Account password recovered successfully. Please sign in with your new password.',
    });
  })
);

// ============================================================================
// ADMINISTRATOR-ONLY USER ACCESS MANAGEMENT (Strictly max 1 ADMIN + 1 OWNER)
// No employee accounts and no public registration.
// ============================================================================

const createAuthorizedUserSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(150),
  email: z.string().trim().email('Valid email address is required').max(255),
  role: z.enum(['ADMIN', 'OWNER']),
  password: strongPasswordSchema,
});

const updateAuthorizedUserSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(150).optional(),
  email: z.string().trim().email('Valid email address is required').max(255).optional(),
  isActive: z.boolean().optional(),
});

const adminResetPasswordSchema = z.object({
  newPassword: strongPasswordSchema,
});

function serializeManagedUser(row: {
  id: string;
  fullName: string;
  email: string;
  role: string;
  isActive: boolean;
  lastLoginAt: Date | null;
  passwordChangedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    role: toAuthorizedRole(row.role),
    isActive: row.isActive,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    passwordChangedAt: row.passwordChangedAt ? row.passwordChangedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * GET /api/auth/users
 * Administrator-only: lists the authorized ADMIN and OWNER accounts (never exposes password hashes).
 */
authRouter.get(
  '/users',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const rows = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        lastLoginAt: users.lastLoginAt,
        passwordChangedAt: users.passwordChangedAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(inArray(users.role, AUTHORIZED_ROLES))
      .orderBy(asc(users.role), asc(users.createdAt));

    res.json({
      users: rows.map(serializeManagedUser),
      maxAccounts: 2,
      allowedRoles: AUTHORIZED_ROLES,
    });
  })
);

/**
 * POST /api/auth/users
 * Administrator-only: creates the missing ADMIN or OWNER slot (strictly max 1 ADMIN + 1 OWNER).
 */
authRouter.post(
  '/users',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const data = createAuthorizedUserSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();
    const db = getDb();

    const created = await db.transaction(async (tx) => {
      const existingRole = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, data.role))
        .limit(1);

      if (existingRole.length > 0) {
        throw new AppError(
          409,
          `An authorized ${data.role} account already exists. Only one Administrator and one Business Owner account are permitted.`,
          'ROLE_SLOT_OCCUPIED'
        );
      }

      const existingEmail = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      if (existingEmail.length > 0) {
        throw new AppError(
          409,
          'This email address is already registered to another account.',
          'EMAIL_IN_USE'
        );
      }

      const passwordHash = await hashPassword(data.password);
      const now = new Date();

      const [inserted] = await tx
        .insert(users)
        .values({
          fullName: data.fullName,
          email: normalizedEmail,
          passwordHash,
          role: data.role,
          isActive: true,
          passwordChangedAt: now,
        })
        .returning();

      return inserted;
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'AUTH_USER_CREATED',
      entityType: 'USER',
      entityId: created.id,
      details: { role: created.role, email: created.email, createdByRole: req.owner!.role },
      req,
    });

    res.status(201).json({
      message: `${created.role === 'ADMIN' ? 'Administrator' : 'Business Owner'} account created successfully.`,
      user: serializeManagedUser(created),
    });
  })
);

/**
 * PUT /api/auth/users/:id
 * Administrator-only: updates name, email, or active status of an authorized account.
 */
authRouter.put(
  '/users/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id || '').trim();
    const data = updateAuthorizedUserSchema.parse(req.body);
    const db = getDb();

    const [target] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, targetId), inArray(users.role, AUTHORIZED_ROLES)))
      .limit(1);

    if (!target) {
      throw new AppError(404, 'Authorized account not found.', 'NOT_FOUND');
    }

    if (data.isActive === false && target.id === req.owner!.id) {
      throw new AppError(
        400,
        'You cannot deactivate your own active Administrator account.',
        'CANNOT_DEACTIVATE_SELF'
      );
    }

    const nextEmail = data.email ? data.email.toLowerCase() : target.email;
    if (nextEmail !== target.email) {
      const conflict = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, nextEmail))
        .limit(1);
      if (conflict[0] && conflict[0].id !== target.id) {
        throw new AppError(
          409,
          'That email address is already assigned to another account.',
          'EMAIL_IN_USE'
        );
      }
    }

    const now = new Date();
    const [updated] = await db
      .update(users)
      .set({
        fullName: data.fullName ?? target.fullName,
        email: nextEmail,
        isActive: data.isActive ?? target.isActive,
        updatedAt: now,
      })
      .where(eq(users.id, target.id))
      .returning();

    invalidateOwnerCache(updated.id);

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'AUTH_USER_UPDATED',
      entityType: 'USER',
      entityId: updated.id,
      details: {
        targetRole: updated.role,
        previousEmail: target.email,
        newEmail: updated.email,
        isActive: updated.isActive,
      },
      req,
    });

    res.json({
      message: 'Authorized account updated successfully.',
      user: serializeManagedUser(updated),
    });
  })
);

/**
 * POST /api/auth/users/:id/reset-password
 * Administrator-only: sets a new password for an authorized account and revokes its older sessions.
 */
authRouter.post(
  '/users/:id/reset-password',
  requireAdmin,
  passwordChangeLimiter,
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id || '').trim();
    const data = adminResetPasswordSchema.parse(req.body);
    const db = getDb();

    const [target] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, targetId), inArray(users.role, AUTHORIZED_ROLES)))
      .limit(1);

    if (!target) {
      throw new AppError(404, 'Authorized account not found.', 'NOT_FOUND');
    }

    const now = new Date();
    const newHash = await hashPassword(data.newPassword);

    await db
      .update(users)
      .set({
        passwordHash: newHash,
        passwordChangedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, target.id));

    invalidateOwnerCache(target.id);

    // If Admin reset their own password, refresh their current cookie so their own session stays live
    if (target.id === req.owner!.id) {
      const token = signSessionToken({
        sub: target.id,
        email: target.email,
        role: toAuthorizedRole(target.role),
      });
      setSessionCookie(res, token);
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'AUTH_ADMIN_PASSWORD_RESET',
      entityType: 'USER',
      entityId: target.id,
      details: { targetRole: target.role, targetEmail: target.email },
      req,
    });

    res.json({
      message: `Password updated for ${target.fullName}. Any older sessions for that account have been revoked.`,
    });
  })
);
