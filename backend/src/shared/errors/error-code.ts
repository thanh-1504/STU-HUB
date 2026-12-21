export enum ErrorCode {
  VALIDATION_FAILED = 'VALIDATION_FAILED',
  INVALID_FILE_TYPE = 'INVALID_FILE_TYPE',
  FILE_TOO_LARGE = 'FILE_TOO_LARGE',
  TOO_MANY_FILES = 'TOO_MANY_FILES',
  UPLOAD_NOT_FOUND = 'UPLOAD_NOT_FOUND',
  INVALID_PAGE_RANGE = 'INVALID_PAGE_RANGE',
  DISPOSABLE_EMAIL = 'DISPOSABLE_EMAIL',
  UNAUTHENTICATED = 'UNAUTHENTICATED',
  INVALID_CREDENTIALS = 'INVALID_CREDENTIALS',
  OTP_INVALID = 'OTP_INVALID',
  REFRESH_TOKEN_INVALID = 'REFRESH_TOKEN_INVALID',
  FORBIDDEN = 'FORBIDDEN',
  EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED',
  ACCOUNT_BANNED = 'ACCOUNT_BANNED',
  NOT_FOUND = 'NOT_FOUND',
  CONFLICT = 'CONFLICT',
  EMAIL_TAKEN = 'EMAIL_TAKEN',
  DUPLICATE_FILE = 'DUPLICATE_FILE',
  FILE_BLOCKED = 'FILE_BLOCKED',
  SCAN_NOT_CLEAN = 'SCAN_NOT_CLEAN',
  ALREADY_REPORTED = 'ALREADY_REPORTED',
  INVALID_STATE = 'INVALID_STATE',
  AI_UNAVAILABLE = 'AI_UNAVAILABLE',
  RATE_LIMITED = 'RATE_LIMITED',
  AI_DAILY_LIMIT = 'AI_DAILY_LIMIT',
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  AI_PROVIDER_ERROR = 'AI_PROVIDER_ERROR',
  STORAGE_ERROR = 'STORAGE_ERROR',
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
}

export const ERROR_DEFINITIONS: Record<
  ErrorCode,
  { status: number; message: string }
> = {
  VALIDATION_FAILED: { status: 400, message: 'Dữ liệu không hợp lệ' },
  INVALID_FILE_TYPE: { status: 400, message: 'Loại file không được hỗ trợ' },
  FILE_TOO_LARGE: { status: 400, message: 'File vượt quá dung lượng cho phép' },
  TOO_MANY_FILES: { status: 400, message: 'Quá số lượng file cho phép' },
  UPLOAD_NOT_FOUND: {
    status: 400,
    message: 'Không tìm thấy file đã tải lên, vui lòng tải lại',
  },
  INVALID_PAGE_RANGE: { status: 400, message: 'Khoảng trang không hợp lệ' },
  DISPOSABLE_EMAIL: {
    status: 400,
    message: 'Không hỗ trợ email dùng một lần, vui lòng dùng email khác',
  },
  UNAUTHENTICATED: { status: 401, message: 'Vui lòng đăng nhập' },
  INVALID_CREDENTIALS: {
    status: 401,
    message: 'Email hoặc mật khẩu không đúng',
  },
  OTP_INVALID: { status: 401, message: 'Mã OTP không đúng hoặc đã hết hạn' },
  REFRESH_TOKEN_INVALID: {
    status: 401,
    message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại',
  },
  FORBIDDEN: {
    status: 403,
    message: 'Bạn không có quyền thực hiện thao tác này',
  },
  EMAIL_NOT_VERIFIED: {
    status: 403,
    message: 'Tài khoản này chưa được xác thực email',
  },
  ACCOUNT_BANNED: { status: 403, message: 'Tài khoản của bạn đã bị khóa' },
  NOT_FOUND: { status: 404, message: 'Không tìm thấy nội dung' },
  CONFLICT: { status: 409, message: 'Dữ liệu đã tồn tại' },
  EMAIL_TAKEN: {
    status: 409,
    message: 'Email này đã có tài khoản, vui lòng đăng nhập',
  },
  DUPLICATE_FILE: { status: 409, message: 'File này đã có trên hệ thống' },
  FILE_BLOCKED: { status: 409, message: 'File này không được phép tải lên' },
  SCAN_NOT_CLEAN: {
    status: 409,
    message: 'File chưa quét virus xong hoặc không an toàn',
  },
  ALREADY_REPORTED: { status: 409, message: 'Bạn đã báo cáo nội dung này rồi' },
  INVALID_STATE: {
    status: 409,
    message: 'Không thể thực hiện thao tác ở trạng thái hiện tại',
  },
  AI_UNAVAILABLE: { status: 422, message: 'Nội dung này không hỗ trợ AI' },
  RATE_LIMITED: {
    status: 429,
    message: 'Bạn thao tác quá nhanh, vui lòng thử lại sau',
  },
  AI_DAILY_LIMIT: { status: 429, message: 'Bạn đã dùng hết lượt AI hôm nay' },
  INTERNAL_ERROR: {
    status: 500,
    message: 'Có lỗi xảy ra, vui lòng thử lại sau',
  },
  AI_PROVIDER_ERROR: {
    status: 502,
    message: 'Dịch vụ AI đang gặp sự cố, vui lòng thử lại sau',
  },
  STORAGE_ERROR: {
    status: 502,
    message: 'Dịch vụ lưu trữ đang gặp sự cố, vui lòng thử lại sau',
  },
  SERVICE_UNAVAILABLE: {
    status: 503,
    message: 'Hệ thống tạm thời gián đoạn, vui lòng thử lại sau',
  },
};
