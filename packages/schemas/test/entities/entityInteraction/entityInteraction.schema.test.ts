import { describe, expect, it } from 'vitest';
import {
    EntityInteractionCaptureBodySchema,
    EntityInteractionKindEnum,
    EntityInteractionKindEnumSchema
} from '../../../src/index.js';

const ID = '550e8400-e29b-41d4-a716-446655440000';
const EVENT = '660e8400-e29b-41d4-a716-446655440000';
const base = { entityType: 'VENUE', entityId: ID };

describe('EntityInteractionCaptureBodySchema', () => {
    it.each([
        'PHONE_CLICK',
        'MAP_CLICK',
        'WEBSITE_CLICK',
        'INSTAGRAM_CLICK',
        'WHATSAPP_CLICK'
    ])('accepts %s without an eventId', (kind) => {
        expect(EntityInteractionCaptureBodySchema.safeParse({ ...base, kind }).success).toBe(true);
    });

    it.each(['TICKET_CLICK'])('accepts %s with an eventId', (kind) => {
        expect(
            EntityInteractionCaptureBodySchema.safeParse({ ...base, kind, eventId: EVENT }).success
        ).toBe(true);
    });

    it.each(['TICKET_CLICK'])('rejects %s without an eventId (AC-5)', (kind) => {
        const r = EntityInteractionCaptureBodySchema.safeParse({ ...base, kind });
        expect(r.success).toBe(false);
        expect(r.error?.issues[0]?.message).toBe('zodError.entityInteraction.eventId.required');
    });

    it('rejects PHONE_CLICK carrying an eventId (AC-5)', () => {
        const r = EntityInteractionCaptureBodySchema.safeParse({
            ...base,
            kind: 'PHONE_CLICK',
            eventId: EVENT
        });
        expect(r.success).toBe(false);
        expect(r.error?.issues[0]?.message).toBe('zodError.entityInteraction.eventId.forbidden');
    });

    it.each([
        ['ACCOMMODATION', 'PHONE_CLICK'],
        ['ACCOMMODATION', 'WEBSITE_CLICK'],
        ['ACCOMMODATION', 'WHATSAPP_CLICK'],
        ['EXPERIENCE', 'PHONE_CLICK'],
        ['EXPERIENCE', 'WEBSITE_CLICK'],
        ['EXPERIENCE', 'WHATSAPP_CLICK']
    ])('accepts %s + %s (HOS-2187)', (entityType, kind) => {
        expect(
            EntityInteractionCaptureBodySchema.safeParse({ entityType, entityId: ID, kind }).success
        ).toBe(true);
    });

    it.each([
        ['ACCOMMODATION', 'MAP_CLICK'],
        ['ACCOMMODATION', 'TICKET_CLICK'],
        ['EXPERIENCE', 'INSTAGRAM_CLICK'],
        ['EXPERIENCE', 'MAP_CLICK'],
        ['VENUE', 'PROVIDER_CONTACT_CLICK'],
        ['ACCOMMODATION', 'PROVIDER_CONTACT_CLICK']
    ])('rejects the invalid pair %s + %s', (entityType, kind) => {
        const r = EntityInteractionCaptureBodySchema.safeParse({
            entityType,
            entityId: ID,
            kind
        });
        expect(r.success).toBe(false);
    });

    it('rejects HOST_TRADE and other entity types: provider taps are not public (HOS-920)', () => {
        for (const entityType of ['HOST_TRADE', 'DESTINATION', 'POST']) {
            const r = EntityInteractionCaptureBodySchema.safeParse({
                entityType,
                entityId: ID,
                kind: 'PHONE_CLICK'
            });
            expect(r.success).toBe(false);
        }
    });

    it('rejects a non-uuid entityId and a non-uuid eventId', () => {
        expect(
            EntityInteractionCaptureBodySchema.safeParse({
                ...base,
                entityId: 'x',
                kind: 'MAP_CLICK'
            }).success
        ).toBe(false);
        expect(
            EntityInteractionCaptureBodySchema.safeParse({
                ...base,
                kind: 'TICKET_CLICK',
                eventId: 'x'
            }).success
        ).toBe(false);
    });
});

describe('EVENT_IMPRESSION (reserved for HOS-2265)', () => {
    it('is not accepted by the public capture body until something emits it', () => {
        const r = EntityInteractionCaptureBodySchema.safeParse({
            ...base,
            kind: 'EVENT_IMPRESSION',
            eventId: EVENT
        });
        expect(r.success).toBe(false);
        expect(r.error?.issues[0]?.message).toBe(
            'zodError.entityInteraction.kind.notForEntityType'
        );
    });
});

describe('EntityInteractionKindEnumSchema', () => {
    it('covers every enum value and rejects others', () => {
        for (const value of Object.values(EntityInteractionKindEnum)) {
            expect(EntityInteractionKindEnumSchema.safeParse(value).success).toBe(true);
        }
        expect(EntityInteractionKindEnumSchema.safeParse('phone_click').success).toBe(false);
    });
});
