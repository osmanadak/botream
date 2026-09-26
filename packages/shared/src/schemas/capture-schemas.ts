import { z } from 'zod';

/**
 * Web element capture: IDE → server (REST, waits) → agent (`capture:web:start`) → Chrome
 * extension → agent → server (`capture:web:result`) → IDE.
 */
export const CAPTURE_EVENTS = {
  /** Server → agent: let the user pick an element in the browser (ack: accepted or reason). */
  webStart: 'capture:web:start',
  /** Server → agent: the IDE gave up (cancel button, closed page, timeout). */
  webCancel: 'capture:web:cancel',
  /** Agent → server: the picked element, or why nothing was picked. */
  webResult: 'capture:web:result',
} as const;

/** How long the IDE waits for the user to pick an element. */
export const WEB_CAPTURE_TIMEOUT_SECONDS = 120;

export const capturedWebElementSchema = z.object({
  /** The recommended selector for --dompath (CSS when it is unique and stable, otherwise XPath). */
  selector: z.string().min(1).max(2000),
  css: z.string().max(2000),
  xpath: z.string().max(2000),
  tagName: z.string().max(100),
  /** Visible text, trimmed and shortened (helps recognise the element). */
  text: z.string().max(200),
  url: z.string().max(2000),
  pageTitle: z.string().max(500),
});
export type CapturedWebElement = z.infer<typeof capturedWebElementSchema>;

export const startWebCaptureRequestSchema = z.object({
  /** Omitted: the only online agent (several online agents require a choice). */
  agentId: z.number().int().positive().optional(),
});
export type StartWebCaptureRequest = z.input<typeof startWebCaptureRequestSchema>;

export const webCaptureResultPayloadSchema = z.object({
  captureId: z.string().min(1).max(100),
  status: z.enum(['captured', 'cancelled', 'failed']),
  // .NET agents send null for absent values.
  element: capturedWebElementSchema.nullish(),
  message: z.string().max(500).nullish(),
});
export type WebCaptureResultPayload = z.infer<typeof webCaptureResultPayloadSchema>;
