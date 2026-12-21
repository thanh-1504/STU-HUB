export const BCRYPT_COST = 12;
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MIN_LENGTH = 8;
export const ACCESS_TOKEN_TTL_SEC = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const REFRESH_REUSE_GRACE_MS = 10 * 1000;
export const REFRESH_COOKIE = 'stu_rt';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';
export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_PER_EMAIL_PER_HOUR = 5;
export const OTP_MAX_PER_IP_PER_HOUR = 50;
export const LOGIN_MAX_FAILURES = 10;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;
export const CODE_CHECK_LIMIT = {
  default: { limit: 100, ttl: 10 * MINUTE_MS },
};
export const LOGIN_LIMIT = { default: { limit: 100, ttl: 15 * MINUTE_MS } };
export const CODE_SENT_MESSAGE =
  'Nếu email cần mã, mã đã được gửi. Vui lòng kiểm tra hộp thư.';
export const PASSWORD_RESET_MESSAGE = 'Đặt lại mật khẩu thành công.';
