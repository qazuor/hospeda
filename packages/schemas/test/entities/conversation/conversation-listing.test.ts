import { describe, expect, it } from 'vitest';
import {
    CreateConversationAnonSchema,
    CreateConversationAuthSchema
} from '../../../src/entities/conversation/conversation.crud.schema.js';

const id = '11111111-1111-4111-8111-111111111111';

describe.each([
    { schema: CreateConversationAuthSchema, guest: {} },
    {
        schema: CreateConversationAnonSchema,
        guest: { guestName: 'Ana', guestEmail: 'ana@example.org' }
    }
])('inquiry target validation', ({ schema, guest }) => {
    const message = { message: 'Hello!', ...guest };

    it.each(['accommodationId', 'venueId', 'experienceId'])('accepts %s alone', (key) => {
        expect(schema.safeParse({ ...message, [key]: id }).success).toBe(true);
    });

    it.each([
        {},
        { venueId: 'invalid' },
        { venueId: id, experienceId: id }
    ])('rejects invalid or ambiguous references %j', (fields) => {
        expect(schema.safeParse({ ...message, ...fields }).success).toBe(false);
    });
});
