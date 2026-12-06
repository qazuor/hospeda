import { describe, expect, it, vi } from 'vitest';
import { createWhatsAppClient } from '../../../src/whatsapp/channel/whatsapp-client.js';

/**
 * Unit tests for the WhatsApp Cloud API client (HOS-2185 T-020, spec §6.8).
 * Fetch and sleep are fakes; nothing touches the network.
 */

const TOKEN = 'secret-access-token';
const PHONE_NUMBER_ID = '1234567890';
const VERSION = 'v26.0';
const URL = `https://graph.facebook.com/${VERSION}/${PHONE_NUMBER_ID}/messages`;

const sendOk = (wamid = 'wamid.OUT1'): Response =>
    new Response(
        JSON.stringify({
            messaging_product: 'whatsapp',
            contacts: [{ input: '5493442123456', wa_id: '5493442123456' }],
            messages: [{ id: wamid }]
        }),
        { status: 200 }
    );

const errorResponse = ({ status, code }: { status: number; code: number }): Response =>
    new Response(JSON.stringify({ error: { message: 'boom', type: 'OAuthException', code } }), {
        status
    });

const setup = (responses: Response[]) => {
    const queue = [...responses];
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => {
        const next = queue.shift();
        if (!next) throw new Error('unexpected extra fetch call');
        return next;
    });
    const sleep = vi.fn(async (_ms: number) => undefined);
    const client = createWhatsAppClient({
        accessToken: TOKEN,
        phoneNumberId: PHONE_NUMBER_ID,
        graphVersion: VERSION,
        fetchImpl,
        sleep
    });
    return { client, fetchImpl, sleep };
};

const bodyOf = (call: unknown[]): Record<string, unknown> =>
    JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>;

describe('createWhatsAppClient', () => {
    describe('sendText', () => {
        it('posts the text payload to the messages endpoint with the bearer token', async () => {
            // Arrange
            const { client, fetchImpl } = setup([sendOk()]);

            // Act
            const result = await client.sendText({ to: '5493442123456', body: 'Hola' });

            // Assert
            expect(result).toEqual({ ok: true, wamid: 'wamid.OUT1' });
            expect(fetchImpl).toHaveBeenCalledTimes(1);
            const call = fetchImpl.mock.calls[0] as unknown[];
            expect(call[0]).toBe(URL);
            const init = call[1] as RequestInit;
            expect(init.method).toBe('POST');
            expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
            expect(bodyOf(call)).toEqual({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: '5493442123456',
                type: 'text',
                text: { body: 'Hola' }
            });
        });

        it('rejects an empty body without calling fetch', async () => {
            const { client, fetchImpl } = setup([]);
            const result = await client.sendText({ to: '5493442123456', body: '' });
            expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
            expect(fetchImpl).not.toHaveBeenCalled();
        });
    });

    describe('sendReplyButtons', () => {
        it('posts an interactive button payload', async () => {
            const { client, fetchImpl } = setup([sendOk('wamid.OUT2')]);

            const result = await client.sendReplyButtons({
                to: '5493442123456',
                body: 'Confirmas?',
                buttons: [
                    { id: 'yes', title: 'Si' },
                    { id: 'no', title: 'No' }
                ]
            });

            expect(result).toEqual({ ok: true, wamid: 'wamid.OUT2' });
            expect(bodyOf(fetchImpl.mock.calls[0] as unknown[])).toEqual({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: '5493442123456',
                type: 'interactive',
                interactive: {
                    type: 'button',
                    body: { text: 'Confirmas?' },
                    action: {
                        buttons: [
                            { type: 'reply', reply: { id: 'yes', title: 'Si' } },
                            { type: 'reply', reply: { id: 'no', title: 'No' } }
                        ]
                    }
                }
            });
        });

        it('rejects 4 buttons without calling fetch', async () => {
            const { client, fetchImpl } = setup([]);
            const result = await client.sendReplyButtons({
                to: '5493442123456',
                body: 'Elegi',
                buttons: [1, 2, 3, 4].map((n) => ({ id: `b${n}`, title: `B${n}` }))
            });
            expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
            expect(fetchImpl).not.toHaveBeenCalled();
        });

        it('rejects a button title over 20 characters', async () => {
            const { client, fetchImpl } = setup([]);
            const result = await client.sendReplyButtons({
                to: '5493442123456',
                body: 'Elegi',
                buttons: [{ id: 'a', title: 'x'.repeat(21) }]
            });
            expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
            expect(fetchImpl).not.toHaveBeenCalled();
        });
    });

    describe('markAsRead', () => {
        it('posts the read status payload', async () => {
            const { client, fetchImpl } = setup([
                new Response(JSON.stringify({ success: true }), { status: 200 })
            ]);

            const result = await client.markAsRead({ wamid: 'wamid.IN1' });

            expect(result).toEqual({ ok: true });
            expect(bodyOf(fetchImpl.mock.calls[0] as unknown[])).toEqual({
                messaging_product: 'whatsapp',
                status: 'read',
                message_id: 'wamid.IN1'
            });
        });
    });

    describe('rate limiting', () => {
        it('retries a 429 once after a 4 s backoff and then succeeds', async () => {
            const { client, fetchImpl, sleep } = setup([
                errorResponse({ status: 429, code: 130429 }),
                sendOk()
            ]);

            const result = await client.sendText({ to: '5493442123456', body: 'Hola' });

            expect(result).toEqual({ ok: true, wamid: 'wamid.OUT1' });
            expect(fetchImpl).toHaveBeenCalledTimes(2);
            expect(sleep).toHaveBeenCalledTimes(1);
            expect(sleep).toHaveBeenCalledWith(4000);
        });

        it('retries a Meta rate-limit code even on a 400 status', async () => {
            const { client, fetchImpl, sleep } = setup([
                errorResponse({ status: 400, code: 131056 }),
                sendOk()
            ]);

            const result = await client.sendText({ to: '5493442123456', body: 'Hola' });

            expect(result.ok).toBe(true);
            expect(fetchImpl).toHaveBeenCalledTimes(2);
            expect(sleep).toHaveBeenCalledWith(4000);
        });

        it('gives up after 3 attempts with rate_limited and backs off 4 s then 16 s', async () => {
            const { client, fetchImpl, sleep } = setup([
                errorResponse({ status: 429, code: 130429 }),
                errorResponse({ status: 429, code: 130429 }),
                errorResponse({ status: 429, code: 130429 })
            ]);

            const result = await client.sendText({ to: '5493442123456', body: 'Hola' });

            expect(result).toMatchObject({ ok: false, error: { code: 'rate_limited' } });
            expect(fetchImpl).toHaveBeenCalledTimes(3);
            expect(sleep.mock.calls.map((c) => c[0])).toEqual([4000, 16000]);
        });
    });

    describe('typed errors', () => {
        it('maps the re-engagement code 131047 to window_closed without retrying', async () => {
            const { client, fetchImpl } = setup([errorResponse({ status: 400, code: 131047 })]);
            const result = await client.sendText({ to: '5493442123456', body: 'Hola' });
            expect(result).toMatchObject({ ok: false, error: { code: 'window_closed' } });
            expect(fetchImpl).toHaveBeenCalledTimes(1);
        });

        it('maps 131026 to invalid_recipient', async () => {
            const { client } = setup([errorResponse({ status: 400, code: 131026 })]);
            const result = await client.sendText({ to: '5493442123456', body: 'Hola' });
            expect(result).toMatchObject({ ok: false, error: { code: 'invalid_recipient' } });
        });

        it('maps anything else to unknown and keeps the Meta code', async () => {
            const { client } = setup([errorResponse({ status: 500, code: 1 })]);
            const result = await client.sendText({ to: '5493442123456', body: 'Hola' });
            expect(result).toMatchObject({
                ok: false,
                error: { code: 'unknown', status: 500, metaCode: 1 }
            });
        });

        it('maps a network failure to unknown', async () => {
            const sleep = vi.fn(async () => undefined);
            const client = createWhatsAppClient({
                accessToken: TOKEN,
                phoneNumberId: PHONE_NUMBER_ID,
                graphVersion: VERSION,
                fetchImpl: async () => {
                    throw new Error('socket hang up');
                },
                sleep
            });
            const result = await client.sendText({ to: '5493442123456', body: 'Hola' });
            expect(result).toMatchObject({ ok: false, error: { code: 'unknown' } });
        });

        it('never includes the access token in an error', async () => {
            const { client } = setup([errorResponse({ status: 500, code: 1 })]);
            const result = await client.sendText({ to: '5493442123456', body: 'Hola' });
            expect(JSON.stringify(result)).not.toContain(TOKEN);
        });
    });
});
