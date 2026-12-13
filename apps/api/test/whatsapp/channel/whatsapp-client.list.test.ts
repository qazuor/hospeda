import { describe, expect, it, vi } from 'vitest';
import { createWhatsAppClient } from '../../../src/whatsapp/channel/whatsapp-client.js';

/**
 * HOS-2971: `sendList`, the interactive list message of the «menu». Fetch is a
 * fake; Meta's limits are enforced before any request leaves.
 */

const sendOk = (): Response =>
    new Response(JSON.stringify({ messages: [{ id: 'wamid.LIST' }] }), { status: 200 });

const setup = () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => sendOk());
    const client = createWhatsAppClient({
        accessToken: 'secret-access-token',
        phoneNumberId: '1234567890',
        graphVersion: 'v26.0',
        fetchImpl,
        sleep: vi.fn(async () => undefined)
    });
    return { client, fetchImpl };
};

const LIST = {
    to: '5493442123456',
    body: '¿En qué te ayudo?',
    buttonText: 'Ver temas',
    sectionTitle: 'Temas',
    rows: [
        { id: 'wa_menu:cat:reviews', title: 'Reseñas', description: 'Lo que opinan' },
        { id: 'wa_menu:cat:help', title: 'Ayuda' }
    ]
} as const;

describe('createWhatsAppClient: sendList', () => {
    it('posts an interactive list payload with one section', async () => {
        // Arrange
        const { client, fetchImpl } = setup();

        // Act
        const result = await client.sendList(LIST);

        // Assert
        expect(result).toEqual({ ok: true, wamid: 'wamid.LIST' });
        const body = JSON.parse((fetchImpl.mock.calls[0]?.[1] as RequestInit).body as string);
        expect(body).toEqual({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: '5493442123456',
            type: 'interactive',
            interactive: {
                type: 'list',
                body: { text: '¿En qué te ayudo?' },
                action: {
                    button: 'Ver temas',
                    sections: [
                        {
                            title: 'Temas',
                            rows: [
                                {
                                    id: 'wa_menu:cat:reviews',
                                    title: 'Reseñas',
                                    description: 'Lo que opinan'
                                },
                                { id: 'wa_menu:cat:help', title: 'Ayuda' }
                            ]
                        }
                    ]
                }
            }
        });
    });

    it.each([
        ['11 rows', { rows: Array.from({ length: 11 }, (_, n) => ({ id: `r${n}`, title: 'R' })) }],
        ['no rows', { rows: [] }],
        ['a row title over 24 characters', { rows: [{ id: 'r', title: 'x'.repeat(25) }] }],
        [
            'a row description over 72 characters',
            { rows: [{ id: 'r', title: 'R', description: 'x'.repeat(73) }] }
        ],
        ['a button over 20 characters', { buttonText: 'x'.repeat(21) }],
        ['a body over 1024 characters', { body: 'x'.repeat(1025) }],
        ['a section title over 24 characters', { sectionTitle: 'x'.repeat(25) }]
    ])('rejects %s without calling Meta', async (_label, override) => {
        // Arrange
        const { client, fetchImpl } = setup();

        // Act
        const result = await client.sendList({ ...LIST, ...override });

        // Assert
        expect(result).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
        expect(fetchImpl).not.toHaveBeenCalled();
    });
});
