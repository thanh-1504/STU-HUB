import { z } from 'zod';

const secret = z.string().min(32, { error: 'must be at least 32 characters' });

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
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    for (const name of ['RESEND_API_KEY', 'MAIL_FROM'] as const) {
      if (!env[name]) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: 'required in production',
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
