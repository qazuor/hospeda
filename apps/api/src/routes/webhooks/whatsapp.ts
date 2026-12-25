/**
 * @file webhooks/whatsapp.ts
 *
 * WhatsApp Cloud API webhook (HOS-2185 T-022, spec §6.3, AC-1, AC-2).
 *
 *   GET  /api/v1/webhooks/whatsapp  verify-token handshake (echoes `hub.challenge`)
 *   POST /api/v1/webhooks/whatsapp  signed delivery from Meta
 *
 * The handshake works regardless of `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED`
 * (AC-1): Meta must be able to subscribe before the assistant is switched on.
 *
 * POST reads the RAW body with `c.req.text()` before anything parses it, then
 * verifies `X-Hub-Signature-256` over those exact bytes. App secret unset
 * answers 500 (but 200 with the assistant flag off, AC-1: nothing is processed
 * and Meta must not retry). With the flag off a signed body stores only what
 * Meta charges for (HOS-3020), and a failure of that write still answers 200. A bad or missing signature answers 401, and in
 * every case nothing reaches the ingestion seam, so nothing is stored (AC-2).
 *
 * Ingestion: {@link CreateWhatsAppWebhookRoutesInput.onSignedBody} receives the
 * verified raw body. The mounted instance uses `createWhatsAppSignedBodyHandler`
 * (channel/ingest.ts: parse, idempotent insert, status callbacks, flag-off
 * behaviour). A handler must swallow parse failures itself and only throw when
 * storage failed, which answers 500 so Meta redelivers (inserts are idempotent
 * on `wamid`).
 *
 * Body size: the global 10 MB cap in `middlewares/body-limit.ts` covers
 * Meta's 3 MB maximum, so no dedicated limit is registered here.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { createRouter } from '../../utils/create-app';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { createWhatsAppSignedBodyHandler } from '../../whatsapp/channel/ingest';
import { verifyWhatsAppSignature } from '../../whatsapp/channel/whatsapp-signature';

/** Ingestion hook that runs only for a request whose signature verified. */
export type WhatsAppSignedBodyHandler = (input: { readonly rawBody: string }) => Promise<void>;

/** Input object for {@link createWhatsAppWebhookRoutes}. */
export interface CreateWhatsAppWebhookRoutesInput {
    /** Ingestion hook; defaults to a no-op (tests inject their own). */
    readonly onSignedBody?: WhatsAppSignedBodyHandler;
}

const noopHandler: WhatsAppSignedBodyHandler = async () => undefined;

/** Constant-time string equality (digests first, so lengths never leak). */
function safeEqual(a: string, b: string): boolean {
    const digest = (value: string) => createHash('sha256').update(value).digest();
    return timingSafeEqual(digest(a), digest(b));
}

/**
 * Builds the WhatsApp webhook router.
 *
 * @param input - Optional ingestion seam.
 * @returns The Hono router, to be mounted at `/api/v1/webhooks/whatsapp`.
 */
export function createWhatsAppWebhookRoutes(input: CreateWhatsAppWebhookRoutesInput = {}) {
    const onSignedBody = input.onSignedBody ?? noopHandler;
    const router = createRouter();

    router.get('/', (c) => {
        const verifyToken = env?.HOSPEDA_WHATSAPP_VERIFY_TOKEN;
        const mode = c.req.query('hub.mode');
        const token = c.req.query('hub.verify_token');
        const challenge = c.req.query('hub.challenge');

        if (
            !verifyToken ||
            mode !== 'subscribe' ||
            token === undefined ||
            challenge === undefined ||
            !safeEqual(token, verifyToken)
        ) {
            apiLogger.warn({ message: 'WhatsApp webhook handshake rejected' });
            return c.text('Forbidden', 403);
        }
        return c.text(challenge, 200);
    });

    router.post('/', async (c) => {
        const appSecret = env?.HOSPEDA_WHATSAPP_APP_SECRET;
        if (!appSecret) {
            // Flag off (AC-1): nothing is processed anyway, and an error here
            // would only make Meta retry a delivery nobody wants.
            if (!env?.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED) {
                return c.json({ received: true }, 200);
            }
            apiLogger.error({ message: 'WhatsApp app secret is not configured' });
            return c.json({ received: false }, 500);
        }

        // RAW body: it must be read before any JSON parsing touches it.
        const rawBody = await c.req.text();
        const verification = verifyWhatsAppSignature({
            rawBody,
            header: c.req.header('x-hub-signature-256'),
            appSecret
        });
        if (!verification.valid) {
            apiLogger.warn({
                message: 'Invalid WhatsApp webhook signature',
                reason: verification.reason
            });
            return c.json({ received: false }, 401);
        }

        try {
            await onSignedBody({ rawBody });
        } catch (error) {
            apiLogger.error({
                message: 'WhatsApp webhook ingestion failed',
                error: error instanceof Error ? error.message : String(error)
            });
            return c.json({ received: false }, 500);
        }
        return c.json({ received: true }, 200);
    });

    return router;
}

/** Router mounted by `routes/index.ts`, wired to idempotent ingestion (T-023). */
export const whatsAppWebhookRoutes = createWhatsAppWebhookRoutes({
    onSignedBody: createWhatsAppSignedBodyHandler()
});
