import nodemailer from 'nodemailer';
import type { SettingValues } from '@task1/shared';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { SettingsService } from './settings-service.js';

export interface MailMessage {
  to: string[];
  subject: string;
  text: string;
}

type SmtpSettings = Pick<SettingValues, 'smtp.host' | 'smtp.port' | 'smtp.secure' | 'smtp.username' | 'smtp.password' | 'smtp.from'>;

/** Sends one message with the given SMTP settings (replaceable in tests). */
export type MailTransport = (smtp: SmtpSettings, message: MailMessage) => Promise<void>;

const SMTP_KEYS = ['smtp.host', 'smtp.port', 'smtp.secure', 'smtp.username', 'smtp.password', 'smtp.from'] as const;

/**
 * TLS from the start: always on port 465 (implicit TLS) and never on 587 (STARTTLS), whatever the
 * setting says, since the wrong choice there only times out or fails with a TLS error.
 */
export function smtpSecure(port: number, secure: boolean): boolean {
  if (port === 465) return true;
  if (port === 587) return false;
  return secure;
}

export const nodemailerTransport: MailTransport = async (smtp, message) => {
  const transporter = nodemailer.createTransport({
    host: smtp['smtp.host'],
    port: smtp['smtp.port'],
    secure: smtpSecure(smtp['smtp.port'], smtp['smtp.secure']),
    ...(smtp['smtp.username'] ? { auth: { user: smtp['smtp.username'], pass: smtp['smtp.password'] } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    await transporter.sendMail({ from: smtp['smtp.from'], to: message.to, subject: message.subject, text: message.text });
  } finally {
    transporter.close();
  }
};

/** Server notifications by email, through the SMTP server configured in the system settings. */
export class MailService {
  constructor(
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly transport: MailTransport = nodemailerTransport,
  ) {}

  async isConfigured(): Promise<boolean> {
    const smtp = await this.settings.getMany(['smtp.host', 'smtp.from']);
    return smtp['smtp.host'] !== '' && smtp['smtp.from'] !== '';
  }

  async send(message: MailMessage): Promise<void> {
    const smtp = await this.settings.getMany(SMTP_KEYS);
    if (!smtp['smtp.host'] || !smtp['smtp.from']) throw AppError.badRequest('Mail is not configured: set the SMTP server and the sender address');
    await this.transport(smtp, message);
  }

  /** Sends a test message; SMTP errors come back as a readable 400 (never with the password). */
  async sendTest(to: string, actor: AuthUser, ipAddress: string): Promise<void> {
    let error: string | null = null;
    try {
      await this.send({
        to: [to],
        subject: 'Botream test email',
        text: `This is a test email from Botream, sent by ${actor.username}.\n\nIf you can read this, notification emails work.`,
      });
    } catch (caught) {
      if (caught instanceof AppError) throw caught;
      error = caught instanceof Error ? caught.message : 'The email could not be sent';
    }
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.mailTest, entityType: 'SystemSetting', details: { to, ok: error === null }, ipAddress });
    if (error) throw AppError.badRequest(`The mail server refused the message: ${error}`);
  }
}
