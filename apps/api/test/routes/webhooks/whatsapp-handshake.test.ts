import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createWhatsAppWebhookRoutes } from '../../../src/routes/webhooks/whatsapp';
import { env } from '../../../src/utils/env';

// `env` is a live binding that `validateApiEnv()` reassigns (it runs more than
// once at import), so it is read through this accessor on every use.
type WhatsAppTestEnv = {
    HOSPEDA_WHATSAPP_ASSISTANT_ENABLED: boolean;
    HOSPEDA_WHATSAPP_APP_SECRET: string | undefined;
    HOSPEDA_WHATSAPP_VERIFY_TOKEN: string | undefined;
};
const mockEnv = new Proxy({} as WhatsAppTestEnv, {
    get: (_t, key) => (env as unknown as Record<string | symbol, unknown>)[key],
    set: (_t, key, value) => {
        (env as unknown as Record<string | symbol, unknown>)[key] = value;
        return true;
    }
});

/**
 * HOS-2185 T-022: GET handshake, raw-body signature gate (AC-1, AC-2).
 * The `onSignedBody` spy stands in for the T-023 ingestion seam: it stands
 * for "something was stored", so it must never run on a rejected request.
 */

const BODY = '{"object":"whatsapp_business_account","entry":[]}';
const sign = (body: string, secret = 'app-secret'): string =>
    `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

const setup = () => {
    const onSignedBody = vi.fn(async (_input: { rawBody: string }) => undefined);
    const app = createWhatsAppWebhookRoutes({ onSignedBody });
    return { app, onSignedBody };
};

const handshake = (
    app: ReturnType<typeof setup>['app'],
    query: string
): Response | Promise<Response> => app.request(`http://localhost/?${query}`);

describe('WhatsApp webhook GET handshake', () => {
    beforeEach(() => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = true;
        mockEnv.HOSPEDA_WHATSAPP_APP_SECRET = 'app-secret';
        mockEnv.HOSPEDA_WHATSAPP_VERIFY_TOKEN = 'verify-me';
    });

    it('echoes the challenge as text/plain for a valid token', async () => {
        const { app } = setup();
        const res = await handshake(
            app,
            'hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345'
        );
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toContain('text/plain');
        expect(await res.text()).toBe('12345');
    });

    it('answers 403 for a wrong token', async () => {
        const { app } = setup();
        const res = await handshake(
            app,
            'hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345'
        );
        expect(res.status).toBe(403);
        expect(await res.text()).not.toContain('12345');
    });

    it('answers 403 for a wrong mode', async () => {
        const { app } = setup();
        const res = await handshake(
            app,
            'hub.mode=unsubscribe&hub.verify_token=verify-me&hub.challenge=12345'
        );
        expect(res.status).toBe(403);
    });

    it('answers 403 when no verify token is configured', async () => {
        mockEnv.HOSPEDA_WHATSAPP_VERIFY_TOKEN = undefined;
        const { app } = setup();
        const res = await handshake(app, 'hub.mode=subscribe&hub.verify_token=&hub.challenge=1');
        expect(res.status).toBe(403);
    });

    it('still answers 200 with the assistant flag off (AC-1)', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;
        const { app } = setup();
        const res = await handshake(
            app,
            'hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=777'
        );
        expect(res.status).toBe(200);
        expect(await res.text()).toBe('777');
    });
});

describe('WhatsApp webhook POST signature gate', () => {
    beforeEach(() => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = true;
        mockEnv.HOSPEDA_WHATSAPP_APP_SECRET = 'app-secret';
        mockEnv.HOSPEDA_WHATSAPP_VERIFY_TOKEN = 'verify-me';
    });

    const post = (app: ReturnType<typeof setup>['app'], headers: Record<string, string>) =>
        app.request('http://localhost/', { method: 'POST', body: BODY, headers });

    it('answers 500 and stores nothing when the app secret is not configured', async () => {
        mockEnv.HOSPEDA_WHATSAPP_APP_SECRET = undefined;
        const { app, onSignedBody } = setup();
        const res = await post(app, { 'x-hub-signature-256': sign(BODY) });
        expect(res.status).toBe(500);
        expect(onSignedBody).not.toHaveBeenCalled();
    });

    it('answers 200 and stores nothing with the flag off and no app secret, so Meta does not retry (AC-1)', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;
        mockEnv.HOSPEDA_WHATSAPP_APP_SECRET = undefined;
        const { app, onSignedBody } = setup();
        const res = await post(app, { 'x-hub-signature-256': sign(BODY) });
        expect(res.status).toBe(200);
        expect(onSignedBody).not.toHaveBeenCalled();
    });

    it('still verifies the signature with the flag off when the app secret is set', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;
        const { app, onSignedBody } = setup();
        const res = await post(app, { 'x-hub-signature-256': sign(BODY, 'other-secret') });
        expect(res.status).toBe(401);
        expect(onSignedBody).not.toHaveBeenCalled();
    });

    it('answers 401 and stores nothing for a bad signature (AC-2)', async () => {
        const { app, onSignedBody } = setup();
        const res = await post(app, { 'x-hub-signature-256': sign(BODY, 'other-secret') });
        expect(res.status).toBe(401);
        expect(onSignedBody).not.toHaveBeenCalled();
    });

    it('answers 401 and stores nothing for a missing signature', async () => {
        const { app, onSignedBody } = setup();
        const res = await post(app, {});
        expect(res.status).toBe(401);
        expect(onSignedBody).not.toHaveBeenCalled();
    });

    it('hands the exact raw body to the seam and answers 200 for a valid signature', async () => {
        const { app, onSignedBody } = setup();
        const res = await post(app, { 'x-hub-signature-256': sign(BODY) });
        expect(res.status).toBe(200);
        expect(onSignedBody).toHaveBeenCalledTimes(1);
        expect(onSignedBody).toHaveBeenCalledWith({ rawBody: BODY });
    });

    it('answers 500 if the seam throws so Meta retries (inserts are idempotent)', async () => {
        const onSignedBody = vi.fn(async () => {
            throw new Error('db down');
        });
        const app = createWhatsAppWebhookRoutes({ onSignedBody });
        const res = await post(app, { 'x-hub-signature-256': sign(BODY) });
        expect(res.status).toBe(500);
    });
});
