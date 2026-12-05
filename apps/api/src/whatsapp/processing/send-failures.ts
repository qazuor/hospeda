/**
 * Send failures a retry cannot fix (HOS-2185 T-047).
 *
 * Shared by the inbound processor and the conversation handler. Kept apart so
 * the handler does not import the processor at runtime (the processor composes
 * the handler as its default conversation port).
 *
 * @module whatsapp/processing/send-failures
 */

import type { OutboundSenderErrorCode } from '../channel/outbound-sender';

/** Reply failures that a retry cannot fix: the row is finished anyway. */
export const FINAL_SEND_FAILURES: ReadonlySet<OutboundSenderErrorCode> = new Set([
    'window_closed',
    'invalid_recipient'
]);
