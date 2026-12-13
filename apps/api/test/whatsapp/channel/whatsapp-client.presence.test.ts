import { describe, expect, it, vi } from 'vitest';
import { createWhatsAppClient } from '../../../src/whatsapp/channel/whatsapp-client.js';

/**
 * Presence calls of the WhatsApp Cloud API client: the typing indicator and the
 * reaction. Fetch and sleep are fakes; nothing touches the network.
 */

const URL = 'https://graph.facebook.com/v26.0/1234567890/messages';

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status });

const setup = (responses: Response[]) => {
    const queue = [...responses];
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => {
        const next = queue.shift();
        if (!next) throw new Error('unexpected extra fetch call');
        return next;
    });
    const sleep = vi.fn(async (_ms: number) => undefined);
    const client = createWhatsAppClient({
        accessToken: 'secret-access-token',
        phoneNumberId: '1234567890',
        graphVersion: 'v26.0',
        fetchImpl,
        sleep
    });
    return { client, fetchImpl, sleep };
};

const bodyOf = (call: unknown[]): Record<string, unknown> =>
    JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>;

describe('createWhatsAppClient presence calls', () => {
    describe('showTypingIndicator', () => {
        it('marks the message read and asks for the text typing indicator', async () => {
            // Arrange
            const { client, fetchImpl } = setup([json({ success: true })]);

            // Act
            const result = await client.showTypingIndicator({ wamid: 'wamid.IN1' });

            // Assert
            expect(result).toEqual({ ok: true });
            expect(fetchImpl.mock.calls[0]?.[0]).toBe(URL);
            expect(bodyOf(fetchImpl.mock.calls[0] as unknown[])).toEqual({
                messaging_product: 'whatsapp',
                status: 'read',
                message_id: 'wamid.IN1',
                typing_indicator: { type: 'text' }
            });
        });

        it('does not retry a rate limit: a late indicator is worse than none', async () => {
            // Arrange
            const { client, fetchImpl, sleep } = setup([
                json({ error: { code: 130429, message: 'throttled' } }, 400)
            ]);

            // Act
            const result = await client.showTypingIndicator({ wamid: 'wamid.IN1' });

            // Assert
            expect(result).toMatchObject({ ok: false, error: { code: 'rate_limited' } });
            expect(fetchImpl).toHaveBeenCalledTimes(1);
            expect(sleep).not.toHaveBeenCalled();
        });

        it('refuses an empty wamid without calling the API', async () => {
            // Arrange
            const { client, fetchImpl } = setup([]);

            // Act
            const result = await client.showTypingIndicator({ wamid: '' });

            // Assert
            expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
            expect(fetchImpl).not.toHaveBeenCalled();
        });
    });

    describe('sendReaction', () => {
        it('posts a reaction to the given message', async () => {
            // Arrange
            const { client, fetchImpl } = setup([json({ messages: [{ id: 'wamid.R1' }] })]);

            // Act
            const result = await client.sendReaction({
                to: '5493442123456',
                wamid: 'wamid.IN1',
                emoji: '👀'
            });

            // Assert
            expect(result).toEqual({ ok: true, wamid: 'wamid.R1' });
            expect(bodyOf(fetchImpl.mock.calls[0] as unknown[])).toEqual({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: '5493442123456',
                type: 'reaction',
                reaction: { message_id: 'wamid.IN1', emoji: '👀' }
            });
        });

        it('does not retry a rate limit', async () => {
            // Arrange
            const { client, fetchImpl, sleep } = setup([
                json({ error: { code: 4, message: 'limit' } }, 400)
            ]);

            // Act
            const result = await client.sendReaction({
                to: '5493442123456',
                wamid: 'wamid.IN1',
                emoji: '👀'
            });

            // Assert
            expect(result).toMatchObject({ ok: false, error: { code: 'rate_limited' } });
            expect(fetchImpl).toHaveBeenCalledTimes(1);
            expect(sleep).not.toHaveBeenCalled();
        });

        it('refuses a missing emoji without calling the API', async () => {
            // Arrange
            const { client, fetchImpl } = setup([]);

            // Act
            const result = await client.sendReaction({
                to: '5493442123456',
                wamid: 'wamid.IN1',
                emoji: ''
            });

            // Assert
            expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
            expect(fetchImpl).not.toHaveBeenCalled();
        });
    });

    describe('removeReaction', () => {
        it('posts a reaction with an empty emoji to take it back', async () => {
            // Arrange
            const { client, fetchImpl } = setup([json({ messages: [{ id: 'wamid.R2' }] })]);

            // Act
            const result = await client.removeReaction({
                to: '5493442123456',
                wamid: 'wamid.IN1'
            });

            // Assert
            expect(result).toEqual({ ok: true, wamid: 'wamid.R2' });
            expect(bodyOf(fetchImpl.mock.calls[0] as unknown[])).toEqual({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: '5493442123456',
                type: 'reaction',
                reaction: { message_id: 'wamid.IN1', emoji: '' }
            });
        });

        it('refuses a missing wamid without calling the API', async () => {
            // Arrange
            const { client, fetchImpl } = setup([]);

            // Act
            const result = await client.removeReaction({ to: '5493442123456', wamid: '' });

            // Assert
            expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
            expect(fetchImpl).not.toHaveBeenCalled();
        });
    });
});
