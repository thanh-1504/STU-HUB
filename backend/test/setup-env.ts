import { config } from 'dotenv';

config({ quiet: true });

// Tests write to the database, so never let them reach the development one.
const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is not set (see .env.example)');
if (!new URL(url).pathname.endsWith('_test')) {
  throw new Error('The TEST_DATABASE_URL database name must end in _test');
}

process.env.DATABASE_URL = url;
process.env.NODE_ENV = 'test';
process.env.FRONTEND_ORIGIN = 'http://localhost:5173';
// Fixed test values, so the e2e tests never depend on the developer's secrets,
// and never send real email.
process.env.JWT_ACCESS_SECRET = 'e2e-jwt-access-secret-0123456789abcdef';
process.env.OTP_HASH_SECRET = 'e2e-otp-hash-secret-0123456789abcdefgh';
process.env.RESEND_API_KEY = '';
process.env.MAIL_FROM = '';
// No real R2: tests that need storage replace StorageService with test/fake-storage.ts.
for (const name of [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
  // No real ClamAV either: test/fake-scanner.ts plays it.
  'CLAMAV_HOST',
]) {
  process.env[name] = '';
}
