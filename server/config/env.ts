import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Load root .env deterministically regardless of process.cwd()
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4005),
  DATABASE_URL: z.string().optional(),
  DIRECT_DATABASE_URL: z.string().optional(),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters').optional(),
  JWT_EXPIRES_IN: z.string().default('7d'),
  APP_URL: z.string().default('http://localhost:5175'),
  OWNER_NAME: z.string().default('MONAPATI Venkata Narsimha Rao'),
  OWNER_EMAIL: z.string().email().default('Sirienterprises4997@gmail.com'),
  OWNER_INITIAL_PASSWORD: z.string().optional(),
  OWNER_RECOVERY_KEY: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default('SIRI ENTERPRISES <Sirienterprises4997@gmail.com>'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment variables. Check .env against .env.example.');
}

export const env = parsed.data;

export function getJwtSecret(): string {
  if (env.NODE_ENV === 'production') {
    if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
      throw new Error(
        'JWT_SECRET environment variable (minimum 32 characters) is required in production.'
      );
    }
    return env.JWT_SECRET;
  }
  if (env.JWT_SECRET && env.JWT_SECRET.length >= 16) {
    return env.JWT_SECRET;
  }
  // Safe dev-only ephemeral fallback; production strictly throws above
  return 'siri-enterprises-dev-only-jwt-secret-key-do-not-use-in-prod';
}

export function isSmtpConfigured(): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
}
