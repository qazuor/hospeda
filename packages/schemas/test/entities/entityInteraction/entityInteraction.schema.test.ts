import { describe, expect, it } from 'vitest';
import {
    CONTACT_INTERACTION_KINDS,
    ENGAGEMENT_CLICK_KINDS_BY_VERTICAL,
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

describe('EVENT_IMPRESSION (HOS-2265)', () => {
    it('accepts a single eventId for one event', () => {
        const r = EntityInteractionCaptureBodySchema.safeParse({
            ...base,
            kind: 'EVENT_IMPRESSION',
            eventId: EVENT
        });
        expect(r.success).toBe(true);
    });

    it('accepts a batch of eventIds and deduplicates them', () => {
        const r = EntityInteractionCaptureBodySchema.safeParse({
            ...base,
            kind: 'EVENT_IMPRESSION',
            eventIds: [EVENT, '770e8400-e29b-41d4-a716-446655440000', EVENT]
        });
        expect(r.success).toBe(true);
        if (r.success) {
            expect(r.data.eventIds).toEqual([EVENT, '770e8400-e29b-41d4-a716-446655440000']);
        }
    });

    it('requires an event reference (eventId or eventIds)', () => {
        const r = EntityInteractionCaptureBodySchema.safeParse({
            ...base,
            kind: 'EVENT_IMPRESSION'
        });
        expect(r.success).toBe(false);
        expect(r.error?.issues[0]?.message).toBe('zodError.entityInteraction.eventId.required');
    });

    it('rejects eventId and eventIds together', () => {
        const r = EntityInteractionCaptureBodySchema.safeParse({
            ...base,
            kind: 'EVENT_IMPRESSION',
            eventId: EVENT,
            eventIds: [EVENT]
        });
        expect(r.success).toBe(false);
        expect(r.error?.issues[0]?.message).toBe(
            'zodError.entityInteraction.eventIds.exclusiveWithEventId'
        );
    });

    it('rejects eventIds for a kind other than EVENT_IMPRESSION', () => {
        const r = EntityInteractionCaptureBodySchema.safeParse({
            ...base,
            kind: 'TICKET_CLICK',
            eventIds: [EVENT]
        });
        expect(r.success).toBe(false);
        expect(r.error?.issues[0]?.message).toBe('zodError.entityInteraction.eventIds.notForKind');
    });

    it('rejects an empty eventIds batch and one over 30 ids', () => {
        expect(
            EntityInteractionCaptureBodySchema.safeParse({
                ...base,
                kind: 'EVENT_IMPRESSION',
                eventIds: []
            }).success
        ).toBe(false);
        const tooMany = Array.from(
            { length: 31 },
            (_, i) => `660e8400-e29b-41d4-a716-44665544${String(i).padStart(4, '0')}`
        );
        expect(
            EntityInteractionCaptureBodySchema.safeParse({
                ...base,
                kind: 'EVENT_IMPRESSION',
                eventIds: tooMany
            }).success
        ).toBe(false);
    });

    it('rejects EVENT_IMPRESSION for accommodation and experience', () => {
        for (const entityType of ['ACCOMMODATION', 'EXPERIENCE']) {
            const r = EntityInteractionCaptureBodySchema.safeParse({
                entityType,
                entityId: ID,
                kind: 'EVENT_IMPRESSION',
                eventId: EVENT
            });
            expect(r.success).toBe(false);
        }
    });
});

describe('unitGroupId (HOS-4128)', () => {
    const listing = { entityType: 'ACCOMMODATION', entityId: ID };
    const messages = (body: Record<string, unknown>) =>
        EntityInteractionCaptureBodySchema.safeParse(body).error?.issues.map((i) => i.message);

    it.each([
        ['UNIT_GROUP_VIEW', EVENT],
        ['WHATSAPP_CLICK', EVENT],
        ['WHATSAPP_CLICK', undefined]
    ])('accepts %s with unitGroupId %s', (kind, unitGroupId) => {
        const r = EntityInteractionCaptureBodySchema.safeParse({ ...listing, kind, unitGroupId });
        expect(r.success).toBe(true);
        expect(r.data?.unitGroupId).toBe(unitGroupId);
    });

    it('requires it on UNIT_GROUP_VIEW, as a uuid', () => {
        expect(messages({ ...listing, kind: 'UNIT_GROUP_VIEW' })).toEqual([
            'zodError.entityInteraction.unitGroupId.required'
        ]);
        expect(messages({ ...listing, kind: 'UNIT_GROUP_VIEW', unitGroupId: 'x' })).toEqual([
            'zodError.entityInteraction.unitGroupId.invalidUuid'
        ]);
    });

    it.each([
        ['ACCOMMODATION', 'PHONE_CLICK'],
        ['ACCOMMODATION', 'WEBSITE_CLICK'],
        ['VENUE', 'WHATSAPP_CLICK'],
        ['EXPERIENCE', 'WHATSAPP_CLICK']
    ])('forbids it on %s + %s', (entityType, kind) => {
        expect(messages({ entityType, entityId: ID, kind, unitGroupId: EVENT })).toEqual([
            'zodError.entityInteraction.unitGroupId.forbidden'
        ]);
    });

    it.each(['VENUE', 'EXPERIENCE'])('rejects UNIT_GROUP_VIEW on %s', (entityType) => {
        expect(
            messages({ entityType, entityId: ID, kind: 'UNIT_GROUP_VIEW', unitGroupId: EVENT })
        ).toEqual(['zodError.entityInteraction.kind.notForEntityType']);
    });
});

describe('CONTACT_INTERACTION_KINDS (HOS-4128)', () => {
    it('is every kind but the two that are not a contact', () => {
        expect([...CONTACT_INTERACTION_KINDS].sort()).toEqual([
            'INSTAGRAM_CLICK',
            'MAP_CLICK',
            'PHONE_CLICK',
            'PROVIDER_CONTACT_CLICK',
            'TICKET_CLICK',
            'WEBSITE_CLICK',
            'WHATSAPP_CLICK'
        ]);
    });

    it('covers every kind the owner panel reports as a contact', () => {
        for (const kind of Object.values(ENGAGEMENT_CLICK_KINDS_BY_VERTICAL).flat()) {
            expect(CONTACT_INTERACTION_KINDS).toContain(kind);
        }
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
