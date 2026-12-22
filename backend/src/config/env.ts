import { z } from 'zod';

const secret = z.string().min(32, { error: 'must be at least 32 characters' });

/** Cloudflare R2. All four or none; none only outside production, then uploads answer STORAGE_ERROR. */
export const R2_VARIABLES = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
] as const;

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    FRONTEND_ORIGIN: z
      .url({ protocol: /^https?$/ })
      .refine((value) => new URL(value).origin === value, {
        error: 'must be an origin without a path or trailing slash',
      }),
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    JWT_ACCESS_SECRET: secret,
    OTP_HASH_SECRET: secret,
    RESEND_API_KEY: z.string().optional(),
    MAIL_FROM: z.string().optional(),
    R2_ACCOUNT_ID: z
      .string()
      .regex(/^[a-f0-9]{32}$/)
      .optional(),
    R2_ACCESS_KEY_ID: z.string().optional(),
    R2_SECRET_ACCESS_KEY: z.string().optional(),
    R2_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
      .optional(),
    // ClamAV (clamd). Optional outside production: then files stay PENDING and nothing can be approved.
    CLAMAV_HOST: z
      .string()
      .regex(/^[A-Za-z0-9.-]+$/)
      .optional(),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  })
  .superRefine((env, ctx) => {
    const r2Given = R2_VARIABLES.filter((name) => env[name] !== undefined);
    const r2Required =
      env.NODE_ENV === 'production' || r2Given.length > 0 ? R2_VARIABLES : [];
    const required = [
      ...(env.NODE_ENV === 'production'
        ? (['RESEND_API_KEY', 'MAIL_FROM', 'CLAMAV_HOST'] as const)
        : []),
      ...r2Required,
    ];
    for (const name of required) {
      if (!env[name]) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: 'required',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;
export function validateEnv(raw: Record<string, unknown>): Env {
  const provided = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== ''),
  );
  const result = envSchema.safeParse(provided);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join('.');
    return `- ${name}: ${name in provided ? 'invalid value' : 'missing'}`;
  });
  throw new Error(
    `Invalid environment variables (see .env.example):\n${problems.join('\n')}`,
  );
}
