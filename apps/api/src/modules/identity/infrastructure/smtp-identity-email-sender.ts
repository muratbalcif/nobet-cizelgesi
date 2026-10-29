import { ServiceUnavailableException } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { IdentityEmailSender } from '../application/identity-email-sender.port';

export class SmtpIdentityEmailSender implements IdentityEmailSender {
  async sendVerificationEmail(email: string, token: string): Promise<void> {
    const link = this.actionLink('/verify-email', token);
    await this.send(email, 'Verify your Nöbet Çizelgesi account', `Verify your email address: ${link}`);
  }

  async sendPasswordResetEmail(email: string, token: string): Promise<void> {
    const link = this.actionLink('/reset-password', token);
    await this.send(email, 'Reset your Nöbet Çizelgesi password', `Reset your password: ${link}`);
  }

  private actionLink(path: string, token: string): string {
    const baseUrl = process.env.APP_BASE_URL ?? 'http://localhost:3001';
    const url = new URL(path, baseUrl);
    url.searchParams.set('token', token);
    return url.toString();
  }

  private async send(to: string, subject: string, text: string): Promise<void> {
    const host = process.env.SMTP_HOST;
    const from = process.env.SMTP_FROM;
    if (!host || !from) throw new ServiceUnavailableException('EMAIL_DELIVERY_UNAVAILABLE');

    const port = Number(process.env.SMTP_PORT ?? 587);
    const transport = nodemailer.createTransport({
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true',
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
      ...(process.env.SMTP_USER && process.env.SMTP_PASSWORD
        ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } }
        : {}),
    });
    try {
      await transport.sendMail({ from, to, subject, text });
    } catch {
      throw new ServiceUnavailableException('EMAIL_DELIVERY_UNAVAILABLE');
    } finally {
      transport.close();
    }
  }
}
