import nodemailer from 'nodemailer';
import { env, isSmtpConfigured } from '../config/env.js';

export interface ResetEmailResult {
  sentViaEmail: boolean;
  devResetUrl?: string;
}

export async function sendPasswordResetEmail(
  recipientEmail: string,
  ownerName: string,
  rawToken: string
): Promise<ResetEmailResult> {
  const baseUrl = env.APP_URL.replace(/\/+$/, '');
  const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

  if (!isSmtpConfigured()) {
    if (env.NODE_ENV !== 'production') {
      console.log('==============================================================');
      console.log('[DEV PASSWORD RESET LINK - SMTP NOT CONFIGURED]');
      console.log(`Owner: ${ownerName} <${recipientEmail}>`);
      console.log(`Reset URL: ${resetUrl}`);
      console.log('==============================================================');
      return { sentViaEmail: false, devResetUrl: resetUrl };
    }
    console.warn(
      '[Mailer] SMTP is not configured in production. Password reset email was not delivered; owner may use OWNER_RECOVERY_KEY recovery or configure SMTP env vars.'
    );
    return { sentViaEmail: false };
  }

  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
  });

  await transporter.sendMail({
    from: env.SMTP_FROM,
    to: recipientEmail,
    subject: 'SIRI ENTERPRISES – Password Reset Request',
    text: [
      `Hello ${ownerName},`,
      '',
      'We received a request to reset the Owner password for SIRI ENTERPRISES Billing & Inventory System.',
      '',
      `Reset your password using this secure link (valid for 30 minutes):`,
      resetUrl,
      '',
      'If you did not request this reset, you can safely ignore this email.',
      '',
      '— SIRI ENTERPRISES (House of Ortho Tools)',
    ].join('\n'),
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #0f172a;">
        <div style="background: #0f2744; color: #ffffff; padding: 20px 24px; border-radius: 8px 8px 0 0;">
          <h2 style="margin: 0; font-size: 18px;">SIRI ENTERPRISES</h2>
          <p style="margin: 4px 0 0; font-size: 12px; color: #cbd5e1;">House of Ortho Tools – Owner Account Security</p>
        </div>
        <div style="border: 1px solid #e2e8f0; border-top: none; padding: 24px; border-radius: 0 0 8px 8px;">
          <p>Hello <strong>${ownerName}</strong>,</p>
          <p>We received a request to reset the password for your SIRI ENTERPRISES Billing &amp; Inventory account.</p>
          <p style="margin: 24px 0;">
            <a href="${resetUrl}" style="background: #0f2744; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 6px; font-weight: 600;">
              Reset Owner Password
            </a>
          </p>
          <p style="font-size: 13px; color: #475569;">This link will expire in <strong>30 minutes</strong> and can only be used once.</p>
          <p style="font-size: 12px; color: #64748b;">If you did not request a password reset, please ignore this email.</p>
        </div>
      </div>
    `,
  });

  return { sentViaEmail: true };
}
