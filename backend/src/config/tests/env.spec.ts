import { validateEnv } from '../env';

const valid = {
  NODE_ENV: 'development',
  PORT: '4000',
  FRONTEND_ORIGIN: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://user:secret-password@localhost:5432/stuhub_dev',
  JWT_ACCESS_SECRET: 'j'.repeat(32),
  OTP_HASH_SECRET: 'o'.repeat(32),
};

const r2 = {
  R2_ACCOUNT_ID: 'a'.repeat(32),
  R2_ACCESS_KEY_ID: 'key-id',
  R2_SECRET_ACCESS_KEY: 'key-secret',
  R2_BUCKET: 'stuhub-files',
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
        CLAMAV_HOST: 'clamav',
        ...r2,
      }),
    ).not.toThrow();
  });

  it('runs without R2 outside production', () => {
    expect(validateEnv(valid).R2_BUCKET).toBeUndefined();
  });

  it('requires R2 in production', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production' })).toThrow(
      'R2_BUCKET: missing',
    );
  });

  it('refuses a partial R2 setup, which would fail only at the first upload', () => {
    const run = () => validateEnv({ ...valid, R2_BUCKET: r2.R2_BUCKET });
    expect(run).toThrow('R2_ACCOUNT_ID: missing');
    expect(run).toThrow('R2_SECRET_ACCESS_KEY: missing');
    expect(validateEnv({ ...valid, ...r2 }).R2_BUCKET).toBe('stuhub-files');
  });

  it('runs without ClamAV outside production, port 3310 by default', () => {
    expect(validateEnv(valid)).toMatchObject({ CLAMAV_PORT: 3310 });
    expect(validateEnv(valid).CLAMAV_HOST).toBeUndefined();
  });

  it('requires ClamAV in production', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production' })).toThrow(
      'CLAMAV_HOST: missing',
    );
  });

  it('refuses a ClamAV host with a scheme or path', () => {
    expect(() =>
      validateEnv({ ...valid, CLAMAV_HOST: 'tcp://clamav/' }),
    ).toThrow('CLAMAV_HOST: invalid value');
  });

  it('refuses an account id that is not 32 hex characters', () => {
    expect(() =>
      validateEnv({ ...valid, ...r2, R2_ACCOUNT_ID: 'not-an-id' }),
    ).toThrow('R2_ACCOUNT_ID: invalid value');
  });
});
