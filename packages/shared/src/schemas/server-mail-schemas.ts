import { z } from 'zod';

/**
 * `mail --action:send` without --smtp: the agent hands the message to the server, which sends it
 * with its own mail settings (Administration → Settings → Mail (SMTP)); the SMTP password never
 * leaves the server.
 */
export const SERVER_MAIL_EVENTS = {
  /** Agent → server (ack): `{ ok: true, server }` or `{ ok: false, reason }`. */
  send: 'mail:send',
} as const;

/** Attachments (base64 text, all together); the socket takes 10 MB per message. */
export const SERVER_MAIL_MAX_ATTACHMENTS_BASE64 = 7_000_000;

const addresses = z.array(z.string().trim().min(3).max(320)).max(100);

export const serverMailRequestSchema = z
  .object({
    executionId: z.string().regex(/^\d+$/),
    /** Empty: the sender address of the mail settings. */
    from: z.string().trim().max(320).optional(),
    to: addresses.min(1),
    cc: addresses.optional(),
    bcc: addresses.optional(),
    replyTo: addresses.optional(),
    subject: z.string().max(1000),
    body: z.string().max(2_000_000),
    html: z.boolean().optional(),
    priority: z.enum(['low', 'normal', 'high']).optional(),
    attachments: z
      .array(z.object({ name: z.string().min(1).max(260), data: z.string().max(SERVER_MAIL_MAX_ATTACHMENTS_BASE64) }))
      .max(20)
      .optional(),
  })
  .superRefine((request, context) => {
    if ((request.attachments ?? []).reduce((total, file) => total + file.data.length, 0) > SERVER_MAIL_MAX_ATTACHMENTS_BASE64) {
      context.addIssue({ code: 'custom', message: 'The attachments are too large together (at most about 5 MB through the server; use --smtp for larger files)' });
    }
  });
export type ServerMailRequest = z.infer<typeof serverMailRequestSchema>;
