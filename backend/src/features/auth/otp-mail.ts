import type { OtpPurpose } from '../../generated/prisma/enums';
import type { MailMessage } from '../../core/mail/mail.types';

const CONTENT: Record<OtpPurpose, { subject: string; action: string }> = {
  VERIFY_EMAIL: {
    subject: 'Mã xác thực email STU HUB',
    action: 'xác thực email cho tài khoản STU HUB',
  },
  RESET_PASSWORD: {
    subject: 'Mã đặt lại mật khẩu STU HUB',
    action: 'đặt lại mật khẩu tài khoản STU HUB',
  },
};

/** Only the 6-digit code is inserted, so nothing user-supplied reaches the HTML. */
export function buildOtpMail(
  to: string,
  purpose: OtpPurpose,
  code: string,
): MailMessage {
  const { subject, action } = CONTENT[purpose];
  const text = [
    `Mã để ${action} của bạn là: ${code}`,
    'Mã có hiệu lực trong 10 phút và chỉ dùng được một lần.',
    'Nếu bạn không yêu cầu mã này, hãy bỏ qua email.',
  ].join('\n');
  const html = `<p>Mã để ${action} của bạn là:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p>
<p>Mã có hiệu lực trong 10 phút và chỉ dùng được một lần.</p>
<p>Nếu bạn không yêu cầu mã này, hãy bỏ qua email.</p>`;
  return { to, subject, text, html };
}
