import { describe, expect, it } from 'vitest';
import { AiChatRequestSchema } from '../../../src/entities/ai/ai-chat.schema.js';

describe('AiChatRequestSchema message limit', () => {
    it.each([
        [20, true],
        [21, false]
    ])('validates %i messages in the listing detail chat', (length, success) => {
        const messages = Array.from({ length }, () => ({
            role: 'user',
            content: 'Is there Wi-Fi?'
        }));

        const result = AiChatRequestSchema.safeParse({
            entityType: 'accommodation',
            entityId: '550e8400-e29b-41d4-a716-446655440001',
            messages
        });

        expect(result.success).toBe(success);
        if (!result.success) {
            expect(result.error.issues).toContainEqual(
                expect.objectContaining({ code: 'too_big', path: ['messages'] })
            );
        }
    });
});
