/**
 * Signed webhook payload builders of the WhatsApp end-to-end flow test
 * (HOS-2185 T-057). Not a test file.
 *
 * @module test/integration/whatsapp/whatsapp-flow.payloads
 */

import { createHmac } from 'node:crypto';

/** Secret Meta signs the webhook with in this suite. */
export const APP_SECRET = 'it-app-secret-hos-2185';

/** `X-Hub-Signature-256` of `body` under `secret`. */
export function signBody(input: { readonly body: string; readonly secret?: string }): string {
    const digest = createHmac('sha256', input.secret ?? APP_SECRET)
        .update(input.body)
        .digest('hex');
    return `sha256=${digest}`;
}

/** Digits-only sender id Meta puts in `from` for an E.164 number. */
export const toWaId = (e164: string): string => e164.replace(/\D/g, '');

const envelope = (value: Record<string, unknown>): string =>
    JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
            {
                id: 'waba-it',
                changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', ...value } }]
            }
        ]
    });

const now = (): string => String(Math.floor(Date.now() / 1000));

/** Raw body of an inbound text message. */
export function textBody(input: {
    readonly wamid: string;
    readonly from: string;
    readonly text: string;
}): string {
    return envelope({
        messages: [
            {
                from: toWaId(input.from),
                id: input.wamid,
                timestamp: now(),
                type: 'text',
                text: { body: input.text }
            }
        ]
    });
}

/** Raw body of an inbound button reply. */
export function buttonBody(input: {
    readonly wamid: string;
    readonly from: string;
    readonly buttonId: string;
    readonly title: string;
}): string {
    return envelope({
        messages: [
            {
                from: toWaId(input.from),
                id: input.wamid,
                timestamp: now(),
                type: 'interactive',
                interactive: {
                    type: 'button_reply',
                    button_reply: { id: input.buttonId, title: input.title }
                }
            }
        ]
    });
}

/** Raw body of a delivery-status callback for one of OUR outbound messages. */
export function statusBody(input: {
    readonly wamid: string;
    readonly to: string;
    readonly status: 'sent' | 'delivered' | 'read' | 'failed';
}): string {
    return envelope({
        statuses: [
            {
                id: input.wamid,
                status: input.status,
                timestamp: now(),
                recipient_id: toWaId(input.to)
            }
        ]
    });
}
