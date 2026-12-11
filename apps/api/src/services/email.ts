import nodemailer from 'nodemailer';
import type { AppConfig } from '../config.js';

export interface EmailSender {
  readonly provider: 'mock' | 'smtp';
  sendVerification(email: string, url: string): Promise<void>;
}
interface Transport {
  sendMail(message: { from: string; to: string; subject: string; text: string }): Promise<unknown>;
}

export class MockEmailSender implements EmailSender {
  readonly provider = 'mock' as const;
  async sendVerification(_email: string, _url: string) {
    void _email;
    void _url;
  }
}
export class SmtpEmailSender implements EmailSender {
  readonly provider = 'smtp' as const;
  private readonly transport: Transport;
  constructor(
    private readonly config: AppConfig,
    transport?: Transport,
  ) {
    if (!config.smtpHost || !config.smtpUser || !config.smtpPassword)
      throw new Error('SMTP is not configured');
    this.transport =
      transport ??
      nodemailer.createTransport(
        {
          host: config.smtpHost,
          port: config.smtpPort,
          secure: config.smtpPort === 465,
          requireTLS: true,
          auth: { user: config.smtpUser, pass: config.smtpPassword },
          tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
          connectionTimeout: 10000,
          greetingTimeout: 10000,
          socketTimeout: 15000,
          logger: false,
          debug: false,
        },
        { disableFileAccess: true, disableUrlAccess: true },
      );
  }
  async sendVerification(email: string, url: string) {
    await this.transport.sendMail({
      from: this.config.emailFrom,
      to: email,
      subject: 'Verify your Wedding Planner account',
      text: 'Verify your account using this link. It expires in 24 hours.\n\n' + url,
    });
  }
}
export function createEmailSender(config: AppConfig): EmailSender {
  return config.emailProvider === 'smtp' ? new SmtpEmailSender(config) : new MockEmailSender();
}
