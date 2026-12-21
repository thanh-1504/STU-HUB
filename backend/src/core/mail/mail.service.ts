import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import type { Env } from '../../config/env';
import type { MailMessage } from './mail.types';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly resend: Resend | undefined;
  private readonly from: string;

  constructor(config: ConfigService<Env, true>) {
    const apiKey = config.get('RESEND_API_KEY', { infer: true });
    this.resend = apiKey ? new Resend(apiKey) : undefined;
    this.from =
      config.get('MAIL_FROM', { infer: true }) ?? 'STU HUB <dev@localhost>';
  }

  async send(message: MailMessage): Promise<void> {
    if (!this.resend) {
      this.logger.log(
        `[dev mail, not sent] to=${message.to} subject="${message.subject}"\n${message.text}`,
      );
      return;
    }

    const { data, error } = await this.resend.emails.send({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    if (error) {
      throw new Error(`Resend refused the message: ${error.name}`);
    }
    this.logger.log(`mail sent id=${data.id}`);
  }
}
