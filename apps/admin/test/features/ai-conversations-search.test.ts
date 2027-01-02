import { describe, expect, it } from 'vitest';
import { AiConversationsSearchSchema } from '@/features/ai-conversations/types';

const entityId = '22222222-2222-4222-8222-222222222222';

describe('AiConversationsSearchSchema', () => {
    it('keeps the listing of an address that names its vertical', () => {
        expect(AiConversationsSearchSchema.parse({ entityType: 'venue', entityId })).toMatchObject({
            entityType: 'venue',
            entityId
        });
    });

    it('drops a listing without its vertical, which no control could show or clear', () => {
        expect(AiConversationsSearchSchema.parse({ entityId }).entityId).toBeUndefined();
    });
});
