import { createSocket } from 'node:dgram';
import { hostname } from 'node:os';
import nodemailer from 'nodemailer';
import type { ServerMailRequest, SettingValues } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { SettingsService } from './settings-service.js';

export interface MailMessage {
  to: string[];
  subject: string;
  text: string;
  /** Empty: the sender address of the settings. */
  from?: string;
  cc?: string[];
  bcc?: string[];
  replyTo?: string[];
  /** The body is HTML. */
  html?: boolean;
  priority?: 'low' | 'normal' | 'high';
  attachments?: { filename: string; content: Buffer }[];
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

/**
 * The name the server introduces itself with (EHLO). Mail servers often refuse a bare Windows
 * computer name (DESKTOP-ABC123: "Invalid HELO name"), so without a dotted name the address
 * literal of the local address towards the mail server is used, e.g. [10.0.0.5].
 */
export async function heloName(host: string, port: number): Promise<string> {
  const name = hostname();
  if (name.includes('.')) return name.toLowerCase();
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    let finished = false;
    const done = (value: string) => {
      if (finished) return;
      finished = true;
      socket.close();
      resolve(value);
    };
    socket.on('error', () => done('[127.0.0.1]'));
    // No packet is sent: connecting a UDP socket only picks the local address of the route.
    socket.connect(port, host, () => done(`[${socket.address().address}]`));
  });
}

export const nodemailerTransport: MailTransport = async (smtp, message) => {
  const transporter = nodemailer.createTransport({
    host: smtp['smtp.host'],
    name: await heloName(smtp['smtp.host'], smtp['smtp.port']),
    port: smtp['smtp.port'],
    secure: smtpSecure(smtp['smtp.port'], smtp['smtp.secure']),
    ...(smtp['smtp.username'] ? { auth: { user: smtp['smtp.username'], pass: smtp['smtp.password'] } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    await transporter.sendMail({
      from: message.from || smtp['smtp.from'],
      to: message.to,
      ...(message.cc?.length ? { cc: message.cc } : {}),
      ...(message.bcc?.length ? { bcc: message.bcc } : {}),
      ...(message.replyTo?.length ? { replyTo: message.replyTo } : {}),
      subject: message.subject,
      ...(message.html ? { html: message.text } : { text: message.text }),
      ...(message.priority && message.priority !== 'normal' ? { priority: message.priority } : {}),
      ...(message.attachments?.length ? { attachments: message.attachments } : {}),
    });
  } finally {
    transporter.close();
  }
};

/** Server notifications by email, through the SMTP server configured in the system settings. */
export class MailService {
  constructor(
    private readonly prisma: PrismaClient,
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

  /**
   * `mail --action:send` without --smtp from a running task: sent with the server's mail settings.
   * Refused unless the execution runs on this agent; SMTP errors come back readable (never the password).
   */
  async sendForAgent(agentId: number, request: ServerMailRequest): Promise<{ server: string }> {
    const execution = await this.prisma.execution.findFirst({ where: { id: BigInt(request.executionId), agentId, status: 'Running' }, select: { id: true } });
    if (!execution) throw AppError.forbidden('The execution is not running on this agent');
    const smtp = await this.settings.getMany(SMTP_KEYS);
    if (!smtp['smtp.host'] || !smtp['smtp.from']) {
      throw AppError.badRequest('Mail is not set up on the Botream server: fill in Administration → Settings → Mail (SMTP), or give the command its own --smtp server');
    }
    const sender = await this.taskSender(request.from, smtp['smtp.from']);
    try {
      await this.transport(smtp, {
        from: sender.from,
        to: request.to,
        cc: request.cc,
        bcc: request.bcc,
        replyTo: request.replyTo ?? (sender.replyTo ? [sender.replyTo] : undefined),
        subject: request.subject,
        text: request.body,
        html: request.html,
        priority: request.priority,
        attachments: request.attachments?.map((file) => ({ filename: file.name, content: Buffer.from(file.data, 'base64') })),
      });
    } catch (caught) {
      throw AppError.badRequest(`The mail server ${smtp['smtp.host']} refused the message: ${caught instanceof Error ? caught.message : 'unknown error'}`);
    }
    return { server: smtp['smtp.host'] };
  }

  /**
   * The From of a task's mail. Unless smtp.allowAnyFrom is on, it is always the settings' sender
   * address, so tasks cannot send in other people's names through the server: a --from with
   * another address keeps its display name and becomes the reply address.
   */
  private async taskSender(requested: string | undefined, configured: string): Promise<{ from: string | undefined; replyTo?: string }> {
    if (!requested || (await this.settings.get('smtp.allowAnyFrom'))) return { from: requested };
    const match = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(requested);
    const address = (match ? match[2]! : requested).trim();
    const name = match?.[1]?.trim();
    if (address.toLowerCase() === configured.trim().toLowerCase()) return { from: requested };
    return { from: name ? `"${name.replace(/"/g, '')}" <${configured}>` : configured, replyTo: address };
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
