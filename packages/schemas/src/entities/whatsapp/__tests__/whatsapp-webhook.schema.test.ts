import { describe, expect, it } from 'vitest';
import { WhatsAppWebhookPayloadSchema } from '../whatsapp-webhook.schema.js';

/**
 * Tests for the Meta WhatsApp Cloud API webhook payload schema (HOS-2185
 * T-018). Fixtures follow the shapes in Meta's webhook reference.
 */

const metadata = { display_phone_number: '15550000000', phone_number_id: '123456789' };

const wrap = (value: Record<string, unknown>, entryId = 'WABA_ID') => ({
    id: entryId,
    changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata, ...value } }]
});

const textMessage = {
    from: '5491123456789',
    id: 'wamid.TEXT',
    timestamp: '1733400000',
    type: 'text',
    text: { body: '¿Cuántas consultas tengo?' }
};

describe('WhatsAppWebhookPayloadSchema', () => {
    it('parses a text message with its contact', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [
                wrap({
                    contacts: [{ profile: { name: 'Ana' }, wa_id: '5491123456789' }],
                    messages: [textMessage]
                })
            ]
        };

        // Act
        const result = WhatsAppWebhookPayloadSchema.parse(payload);

        // Assert
        const value = result.entry[0]?.changes[0]?.value;
        expect(value?.contacts?.[0]?.wa_id).toBe('5491123456789');
        expect(value?.messages?.[0]).toMatchObject({
            type: 'text',
            from: '5491123456789',
            text: { body: '¿Cuántas consultas tengo?' }
        });
    });

    it('parses an interactive button reply', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [
                wrap({
                    messages: [
                        {
                            from: '5491123456789',
                            id: 'wamid.BUTTON',
                            timestamp: '1733400001',
                            type: 'interactive',
                            context: { from: '15550000000', id: 'wamid.PROMPT' },
                            interactive: {
                                type: 'button_reply',
                                button_reply: { id: 'confirm:abc', title: 'Confirmar' }
                            }
                        }
                    ]
                })
            ]
        };

        // Act
        const message =
            WhatsAppWebhookPayloadSchema.parse(payload).entry[0]?.changes[0]?.value.messages?.[0];

        // Assert
        expect(message?.type).toBe('interactive');
        expect(message?.type === 'interactive' && message.interactive.button_reply).toEqual({
            id: 'confirm:abc',
            title: 'Confirmar'
        });
    });

    it('parses an interactive list reply with its row id (HOS-2971)', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [
                wrap({
                    messages: [
                        {
                            from: '5491123456789',
                            id: 'wamid.LIST',
                            timestamp: '1733400002',
                            type: 'interactive',
                            interactive: {
                                type: 'list_reply',
                                list_reply: {
                                    id: 'wa_menu:cat:reviews',
                                    title: 'Reseñas',
                                    description: 'Ver y responder reseñas'
                                }
                            }
                        }
                    ]
                })
            ]
        };

        // Act
        const message =
            WhatsAppWebhookPayloadSchema.parse(payload).entry[0]?.changes[0]?.value.messages?.[0];

        // Assert
        expect(message?.type === 'interactive' && message.interactive.list_reply).toEqual({
            id: 'wa_menu:cat:reviews',
            title: 'Reseñas',
            description: 'Ver y responder reseñas'
        });
        expect(message?.type === 'interactive' && message.interactive.button_reply).toBeUndefined();
    });

    it('parses a voice note as an audio message with its media id (HOS-2923)', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [
                wrap({
                    messages: [
                        {
                            from: '5491123456789',
                            id: 'wamid.AUDIO',
                            timestamp: '1733400003',
                            type: 'audio',
                            audio: {
                                id: 'media-audio-1',
                                mime_type: 'audio/ogg; codecs=opus',
                                sha256: 'x',
                                voice: true
                            }
                        }
                    ]
                })
            ]
        };

        // Act
        const message =
            WhatsAppWebhookPayloadSchema.parse(payload).entry[0]?.changes[0]?.value.messages?.[0];

        // Assert
        expect(message).toMatchObject({
            type: 'audio',
            audio: { id: 'media-audio-1', mime_type: 'audio/ogg; codecs=opus', voice: true }
        });
    });

    it('degrades an audio message without a media id to other instead of rejecting the batch', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [
                wrap({
                    messages: [
                        {
                            from: '5491123456789',
                            id: 'wamid.AUDIO',
                            timestamp: '1733400003',
                            type: 'audio',
                            audio: { mime_type: 'audio/ogg' }
                        }
                    ]
                })
            ]
        };

        // Act
        const result = WhatsAppWebhookPayloadSchema.safeParse(payload);

        // Assert
        expect(result.success).toBe(true);
        expect(result.data?.entry[0]?.changes[0]?.value.messages?.[0]).toMatchObject({
            type: 'other',
            originalType: 'audio'
        });
    });

    it('keeps an unsupported message type as other, with its original type', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [
                wrap({
                    messages: [
                        {
                            from: '5491123456789',
                            id: 'wamid.IMAGE',
                            timestamp: '1733400002',
                            type: 'image',
                            image: { id: 'media-1', mime_type: 'image/jpeg', sha256: 'x' }
                        }
                    ]
                })
            ]
        };

        // Act
        const message =
            WhatsAppWebhookPayloadSchema.parse(payload).entry[0]?.changes[0]?.value.messages?.[0];

        // Assert
        expect(message).toMatchObject({ type: 'other', originalType: 'image', id: 'wamid.IMAGE' });
    });

    it('parses a status callback, accepting null for absent fields', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [
                wrap({
                    contacts: null,
                    messages: null,
                    statuses: [
                        {
                            id: 'wamid.OUT',
                            status: 'delivered',
                            timestamp: '1733400003',
                            recipient_id: '5491123456789',
                            conversation: null,
                            pricing: { billable: true, category: 'service' }
                        }
                    ]
                })
            ]
        };

        // Act
        const value = WhatsAppWebhookPayloadSchema.parse(payload).entry[0]?.changes[0]?.value;

        // Assert
        expect(value?.statuses?.[0]).toMatchObject({
            id: 'wamid.OUT',
            status: 'delivered',
            recipient_id: '5491123456789'
        });
    });

    it('parses a batch with two entries', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [
                wrap({ messages: [textMessage] }, 'WABA_1'),
                wrap({ messages: [{ ...textMessage, id: 'wamid.TEXT2' }] }, 'WABA_2')
            ]
        };

        // Act
        const result = WhatsAppWebhookPayloadSchema.parse(payload);

        // Assert
        expect(result.entry.map((entry) => entry.id)).toEqual(['WABA_1', 'WABA_2']);
    });

    it('keeps unknown fields (passthrough)', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [wrap({ messages: [{ ...textMessage, future_field: 1 }] })]
        };

        // Act
        const message =
            WhatsAppWebhookPayloadSchema.parse(payload).entry[0]?.changes[0]?.value.messages?.[0];

        // Assert
        expect(message).toHaveProperty('future_field', 1);
    });

    it.each([
        ['another webhook object', { object: 'page', entry: [] }],
        ['entry not an array', { object: 'whatsapp_business_account', entry: {} }],
        [
            'text message without body',
            {
                object: 'whatsapp_business_account',
                entry: [wrap({ messages: [{ ...textMessage, text: {} }] })]
            }
        ],
        [
            'unknown status value',
            {
                object: 'whatsapp_business_account',
                entry: [
                    wrap({
                        statuses: [
                            { id: 'w', status: 'exploded', timestamp: '1', recipient_id: '54' }
                        ]
                    })
                ]
            }
        ]
    ])('rejects a malformed payload: %s', (_label, payload) => {
        // Act
        const result = WhatsAppWebhookPayloadSchema.safeParse(payload);

        // Assert
        expect(result.success).toBe(false);
    });

    it('degrades an audio whose media id exceeds the 255-char column to other', () => {
        // Arrange
        const payload = {
            object: 'whatsapp_business_account',
            entry: [
                wrap({
                    messages: [
                        {
                            from: '5491123456789',
                            id: 'wamid.LONG',
                            timestamp: '1733400003',
                            type: 'audio',
                            audio: { id: 'x'.repeat(256), mime_type: 'audio/ogg' }
                        }
                    ]
                })
            ]
        };

        // Act
        const result = WhatsAppWebhookPayloadSchema.safeParse(payload);

        // Assert
        expect(result.success).toBe(true);
        expect(result.data?.entry[0]?.changes[0]?.value.messages?.[0]).toMatchObject({
            type: 'other',
            originalType: 'audio'
        });
    });
});
