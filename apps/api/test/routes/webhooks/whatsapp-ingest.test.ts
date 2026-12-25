import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    createWhatsAppWebhookRoutes,
    whatsAppWebhookRoutes
} from '../../../src/routes/webhooks/whatsapp';
import { env } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';
import {
    createWhatsAppSignedBodyHandler,
    type IngestDeps
} from '../../../src/whatsapp/channel/ingest';

/**
 * HOS-2185 T-023: idempotent ingest of signed webhook bodies (AC-1, AC-3, AC-12).
 * Models are in-memory fakes (the global @repo/db mock has no WhatsApp models);
 * the env is the real live binding, mutated per test.
 */

const mockEnv = new Proxy({} as Record<string, unknown>, {
    get: (_t, key) => (env as unknown as Record<string | symbol, unknown>)[key],
    set: (_t, key, value) => {
        (env as unknown as Record<string | symbol, unknown>)[key] = value;
        return true;
    }
});

const sign = (body: string): string =>
    `sha256=${createHmac('sha256', 'app-secret').update(body).digest('hex')}`;

interface InRow {
    id: string;
    wamid: string;
    fromPhone: string;
    type: string;
    body: string | null;
    buttonPayload: string | null;
    mediaId: string | null;
    receivedAt: Date;
}

const textMessage = (id: string, from = '5493442123456', body = 'hola') => ({
    from,
    id,
    timestamp: '1764936000',
    type: 'text',
    text: { body }
});

const envelope = (value: Record<string, unknown>[]) =>
    JSON.stringify({
        object: 'whatsapp_business_account',
        entry: value.map((v, i) => ({
            id: `waba-${i}`,
            changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', ...v } }]
        }))
    });

const setup = () => {
    const rows: InRow[] = [];
    const statusCalls: { wamid: string; status: string }[] = [];
    const pricingCalls: Record<string, unknown>[] = [];
    const deps: IngestDeps = {
        inbound: {
            async insertIfNew(args) {
                if (rows.some((r) => r.wamid === args.wamid)) return { inserted: false, row: null };
                const row: InRow = {
                    id: `in-${rows.length + 1}`,
                    wamid: args.wamid,
                    fromPhone: args.fromPhone,
                    type: args.type,
                    body: args.body ?? null,
                    buttonPayload: args.buttonPayload ?? null,
                    mediaId: args.mediaId ?? null,
                    receivedAt: args.receivedAt
                };
                rows.push(row);
                return { inserted: true, row: row as never };
            }
        },
        outbound: {
            async updateStatusByWamid(args) {
                statusCalls.push({ wamid: args.wamid, status: args.status });
                return {} as never;
            }
        },
        pricing: {
            async recordStatus(args) {
                pricingCalls.push({ ...args });
            }
        }
    };
    const dispatch = vi.fn(async (_input: { inboundIds: readonly string[] }) => undefined);
    const app = createWhatsAppWebhookRoutes({
        onSignedBody: createWhatsAppSignedBodyHandler({ deps, dispatch })
    });
    const post = (body: string) =>
        app.request('http://localhost/', {
            method: 'POST',
            body,
            headers: { 'x-hub-signature-256': sign(body) }
        });
    return { rows, statusCalls, pricingCalls, dispatch, post };
};

describe('WhatsApp webhook ingest', () => {
    beforeEach(() => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = true;
        mockEnv.HOSPEDA_WHATSAPP_APP_SECRET = 'app-secret';
    });

    it('stores one normalized row for an inbound text and dispatches its id', async () => {
        const { rows, dispatch, post } = setup();

        const res = await post(envelope([{ messages: [textMessage('wamid.A')] }]));

        expect(res.status).toBe(200);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            wamid: 'wamid.A',
            fromPhone: '+5493442123456',
            type: 'text',
            body: 'hola',
            receivedAt: new Date(1764936000 * 1000)
        });
        expect(dispatch).toHaveBeenCalledWith({ inboundIds: ['in-1'] });
    });

    it('stores one row when the same wamid is posted twice and dispatches once (AC-3)', async () => {
        const { rows, dispatch, post } = setup();
        const body = envelope([{ messages: [textMessage('wamid.A')] }]);

        const first = await post(body);
        const second = await post(body);

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(rows).toHaveLength(1);
        expect(dispatch).toHaveBeenCalledTimes(1);
    });

    it('stores both messages of a 2-entry batch', async () => {
        const { rows, dispatch, post } = setup();

        const res = await post(
            envelope([
                { messages: [textMessage('wamid.A')] },
                { messages: [textMessage('wamid.B', '5493442000111', 'chau')] }
            ])
        );

        expect(res.status).toBe(200);
        expect(rows.map((r) => r.wamid)).toEqual(['wamid.A', 'wamid.B']);
        expect(dispatch).toHaveBeenCalledWith({ inboundIds: ['in-1', 'in-2'] });
    });

    it.each([
        ['Danish', '4520123456', '+4520123456'],
        ['Singapore', '6591234567', '+6591234567'],
        ['US', '14155550123', '+14155550123'],
        ['Argentine mobile', '5493442123456', '+5493442123456'],
        ['Argentine wa_id without the 9', '543442123456', '+5493442123456']
    ])('stores a %s wa_id as its own E.164 number, never as a fake Argentine one', async (_label, from, expected) => {
        const { rows, post } = setup();

        await post(envelope([{ messages: [textMessage('wamid.A', from)] }]));

        expect(rows[0]?.fromPhone).toBe(expected);
    });

    it('stores a button reply payload and an unsupported type as other', async () => {
        const { rows, post } = setup();

        await post(
            envelope([
                {
                    messages: [
                        {
                            from: '5493442123456',
                            id: 'wamid.BTN',
                            timestamp: '1764936000',
                            type: 'interactive',
                            interactive: {
                                type: 'button_reply',
                                button_reply: { id: 'confirm:1', title: 'Sí' }
                            }
                        },
                        {
                            from: '5493442123456',
                            id: 'wamid.IMG',
                            timestamp: '1764936000',
                            type: 'image'
                        }
                    ]
                }
            ])
        );

        expect(rows[0]).toMatchObject({ type: 'interactive', buttonPayload: 'confirm:1' });
        expect(rows[1]).toMatchObject({ type: 'other', body: null, buttonPayload: null });
    });

    it('stores a list reply like a button reply: row id as payload, title as body (HOS-2971)', async () => {
        const { rows, post } = setup();

        await post(
            envelope([
                {
                    messages: [
                        {
                            from: '5493442123456',
                            id: 'wamid.LIST',
                            timestamp: '1764936000',
                            type: 'interactive',
                            interactive: {
                                type: 'list_reply',
                                list_reply: { id: 'wa_menu:cat:reviews', title: 'Reseñas' }
                            }
                        }
                    ]
                }
            ])
        );

        expect(rows[0]).toMatchObject({
            type: 'interactive',
            body: 'Reseñas',
            buttonPayload: 'wa_menu:cat:reviews'
        });
    });

    it('stores a voice note as an audio row with its media id and no body (HOS-2923 AC-1)', async () => {
        const { rows, dispatch, post } = setup();

        await post(
            envelope([
                {
                    messages: [
                        {
                            from: '5493442123456',
                            id: 'wamid.AUD',
                            timestamp: '1764936000',
                            type: 'audio',
                            audio: {
                                id: 'media-77',
                                mime_type: 'audio/ogg; codecs=opus',
                                voice: true
                            }
                        }
                    ]
                }
            ])
        );

        expect(rows[0]).toMatchObject({
            type: 'audio',
            body: null,
            buttonPayload: null,
            mediaId: 'media-77'
        });
        expect(dispatch).toHaveBeenCalledWith({ inboundIds: ['in-1'] });
    });

    it('stores an audio without a media id as other and keeps the rest of the batch', async () => {
        const { rows, post } = setup();

        const res = await post(
            envelope([
                {
                    messages: [
                        {
                            from: '5493442123456',
                            id: 'wamid.NOID',
                            timestamp: '1764936000',
                            type: 'audio',
                            audio: { mime_type: 'audio/ogg' }
                        },
                        textMessage('wamid.B')
                    ]
                }
            ])
        );

        expect(res.status).toBe(200);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({ type: 'other', mediaId: null });
        expect(rows[1]).toMatchObject({ type: 'text' });
    });

    it('stores no media id for a text row', async () => {
        const { rows, post } = setup();

        await post(envelope([{ messages: [textMessage('wamid.A')] }]));

        expect(rows[0]?.mediaId).toBeNull();
    });

    it('applies a delivered status to the outbound row and dispatches nothing', async () => {
        const { statusCalls, dispatch, post } = setup();

        const res = await post(
            envelope([
                {
                    statuses: [
                        {
                            id: 'wamid.OUT',
                            status: 'delivered',
                            timestamp: '1764936000',
                            recipient_id: '5493442123456'
                        }
                    ]
                }
            ])
        );

        expect(res.status).toBe(200);
        expect(statusCalls).toEqual([{ wamid: 'wamid.OUT', status: 'delivered' }]);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('answers 200 and processes nothing with the flag off (AC-1)', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;
        const { rows, statusCalls, dispatch, post } = setup();

        const res = await post(
            envelope([
                {
                    messages: [textMessage('wamid.A')],
                    statuses: [{ id: 'w', status: 'read', timestamp: '1', recipient_id: '549' }]
                }
            ])
        );

        expect(res.status).toBe(200);
        expect(rows).toHaveLength(0);
        expect(statusCalls).toHaveLength(0);
        expect(dispatch).not.toHaveBeenCalled();
    });

    const pricedStatus = (status: string, extra: Record<string, unknown> = {}) => ({
        id: 'wamid.OUT',
        status,
        timestamp: '1764936000',
        recipient_id: '5493442123456',
        ...extra
    });

    it('records what Meta charges for, keyed by a hash of the wamid (HOS-3020)', async () => {
        const { pricingCalls, post } = setup();

        await post(
            envelope([
                {
                    statuses: [
                        pricedStatus('sent', {
                            pricing: {
                                billable: true,
                                category: 'authentication-international',
                                type: 'regular'
                            }
                        }),
                        pricedStatus('delivered')
                    ]
                }
            ])
        );

        expect(pricingCalls).toHaveLength(2);
        expect(pricingCalls[0]).toMatchObject({
            billable: true,
            category: 'authentication_international',
            pricingType: 'regular',
            deliveredAt: null
        });
        expect(pricingCalls[1]).toMatchObject({
            billable: null,
            category: null,
            deliveredAt: new Date(1764936000 * 1000)
        });
        expect(pricingCalls[0]?.wamidHash).toMatch(/^[0-9a-f]{64}$/);
        expect(pricingCalls[1]?.wamidHash).toBe(pricingCalls[0]?.wamidHash);
    });

    it('records pricing with the assistant flag off too (HOS-3020)', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;
        const { rows, statusCalls, pricingCalls, post } = setup();

        await post(
            envelope([
                {
                    messages: [textMessage('wamid.A')],
                    statuses: [
                        pricedStatus('sent', {
                            pricing: { billable: true, category: 'marketing' }
                        })
                    ]
                }
            ])
        );

        expect(pricingCalls).toHaveLength(1);
        expect(rows).toHaveLength(0);
        expect(statusCalls).toHaveLength(0);
    });

    it('keeps the batch when pricing has an unexpected shape (HOS-3020)', async () => {
        const { statusCalls, pricingCalls, post } = setup();

        await post(envelope([{ statuses: [pricedStatus('sent', { pricing: 'free' })] }]));

        expect(statusCalls).toHaveLength(1);
        expect(pricingCalls).toHaveLength(0);
    });

    it('answers 200 and stores nothing for a malformed signed payload', async () => {
        const { rows, dispatch, post } = setup();

        const notJson = await post('not json at all');
        const wrongShape = await post(JSON.stringify({ object: 'page', entry: 'x' }));

        expect(notJson.status).toBe(200);
        expect(wrongShape.status).toBe(200);
        expect(rows).toHaveLength(0);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('answers 500 when storage fails so Meta redelivers', async () => {
        const failing = createWhatsAppWebhookRoutes({
            onSignedBody: createWhatsAppSignedBodyHandler({
                deps: {
                    inbound: {
                        async insertIfNew() {
                            throw new Error('db down');
                        }
                    },
                    outbound: { updateStatusByWamid: async () => null },
                    pricing: { recordStatus: async () => undefined }
                },
                dispatch: async () => undefined
            })
        });
        const body = envelope([{ messages: [textMessage('wamid.A')] }]);

        const res = await failing.request('http://localhost/', {
            method: 'POST',
            body,
            headers: { 'x-hub-signature-256': sign(body) }
        });

        expect(res.status).toBe(500);
    });

    it('does not let a failing dispatch affect the response', async () => {
        const { dispatch, post } = setup();
        dispatch.mockRejectedValueOnce(new Error('boom'));

        const res = await post(envelope([{ messages: [textMessage('wamid.A')] }]));

        expect(res.status).toBe(200);
    });
});

describe('spend watch failures (HOS-3020)', () => {
    beforeEach(() => {
        mockEnv.HOSPEDA_WHATSAPP_APP_SECRET = 'app-secret';
    });

    const delivered = (pricing: Record<string, unknown>) => ({
        id: 'wamid.P',
        status: 'delivered',
        timestamp: '1764936000',
        recipient_id: '5493442123456',
        pricing
    });

    const failingApp = () => {
        const calls: string[] = [];
        const deps: IngestDeps = {
            inbound: {
                async insertIfNew() {
                    calls.push('inbound');
                    return { inserted: false, row: null };
                }
            },
            outbound: {
                async updateStatusByWamid() {
                    calls.push('outbound');
                    return {} as never;
                }
            },
            pricing: {
                async recordStatus() {
                    calls.push('pricing');
                    throw new Error('db down');
                }
            }
        };
        const dispatch = vi.fn(async () => undefined);
        const app = createWhatsAppWebhookRoutes({
            onSignedBody: createWhatsAppSignedBodyHandler({ deps, dispatch })
        });
        const post = (body: string) =>
            app.request('http://localhost/', {
                method: 'POST',
                body,
                headers: { 'x-hub-signature-256': sign(body) }
            });
        return { calls, dispatch, post };
    };

    const body = envelope([{ statuses: [delivered({ billable: true, category: 'utility' })] }]);

    it('answers 200 and does nothing else with the flag off', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;
        const { calls, dispatch, post } = failingApp();

        const res = await post(body);

        expect(res.status).toBe(200);
        expect(calls).toEqual(['pricing']);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('still updates the outbound status with the flag on', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = true;
        const { calls, post } = failingApp();

        const res = await post(body);

        expect(res.status).toBe(200);
        expect(calls).toEqual(['outbound', 'pricing']);
    });

    it('warns, without the wamid, when pricing arrives without `billable`', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;
        const warn = vi.spyOn(apiLogger, 'warn');
        const { post } = failingApp();

        await post(envelope([{ statuses: [delivered({ category: 'utility', type: 'regular' })] }]));

        expect(warn).toHaveBeenCalledWith(
            expect.objectContaining({
                message: 'WhatsApp status pricing arrived without `billable`'
            })
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain('wamid.P');
        warn.mockRestore();
    });
});

describe('mounted WhatsApp webhook instance', () => {
    it('is wired to ingestion: flag off answers 200 without touching any model (AC-1)', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;
        mockEnv.HOSPEDA_WHATSAPP_APP_SECRET = 'app-secret';
        const body = envelope([{ messages: [textMessage('wamid.A')] }]);

        const res = await whatsAppWebhookRoutes.request('http://localhost/', {
            method: 'POST',
            body,
            headers: { 'x-hub-signature-256': sign(body) }
        });

        expect(res.status).toBe(200);
    });

    it('is wired to ingestion: flag on reaches the real models (mocked away here), so storage fails with 500', async () => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = true;
        mockEnv.HOSPEDA_WHATSAPP_APP_SECRET = 'app-secret';
        const body = envelope([{ messages: [textMessage('wamid.A')] }]);

        const res = await whatsAppWebhookRoutes.request('http://localhost/', {
            method: 'POST',
            body,
            headers: { 'x-hub-signature-256': sign(body) }
        });

        expect(res.status).toBe(500);
    });
});
