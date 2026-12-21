import { validateEnv } from '../env';

const valid = {
  NODE_ENV: 'development',
  PORT: '4000',
  FRONTEND_ORIGIN: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://user:secret-password@localhost:5432/stuhub_dev',
  JWT_ACCESS_SECRET: 'j'.repeat(32),
  OTP_HASH_SECRET: 'o'.repeat(32),
};

describe('validateEnv', () => {
  it('converts numbers and fills in defaults', () => {
    expect(validateEnv(valid)).toMatchObject({ PORT: 4000, TRUST_PROXY: 0 });
  });

  it.each([
    ['absent', undefined],
    ['empty', ''],
  ])('names the variable when DATABASE_URL is %s', (_case, value) => {
    expect(() => validateEnv({ ...valid, DATABASE_URL: value })).toThrow(
      'DATABASE_URL',
    );
  });

  it('does not print values', () => {
    const run = () =>
      validateEnv({ ...valid, DATABASE_URL: 'mysql://u:secret-password@h/db' });

    expect(run).toThrow('DATABASE_URL: invalid value');
    expect(run).not.toThrow('secret-password');
  });

  it('refuses a frontend origin with a trailing slash', () => {
    expect(() =>
      validateEnv({ ...valid, FRONTEND_ORIGIN: 'http://localhost:5173/' }),
    ).toThrow('FRONTEND_ORIGIN');
  });

  it('refuses a secret shorter than 32 characters', () => {
    expect(() => validateEnv({ ...valid, JWT_ACCESS_SECRET: 'short' })).toThrow(
      'JWT_ACCESS_SECRET: invalid value',
    );
  });

  it('runs without a mail key outside production', () => {
    expect(validateEnv(valid).RESEND_API_KEY).toBeUndefined();
  });

  it('requires the mail key and sender in production', () => {
    const run = () => validateEnv({ ...valid, NODE_ENV: 'production' });
    expect(run).toThrow('RESEND_API_KEY: missing');
    expect(run).toThrow('MAIL_FROM: missing');
    expect(() =>
      validateEnv({
        ...valid,
        NODE_ENV: 'production',
        RESEND_API_KEY: 're_x',
        MAIL_FROM: 'STU HUB <no-reply@stuhub.vn>',
      }),
    ).not.toThrow();
  });
});
