import { describe, expect, it } from 'vitest';
import {
    EventAdminSchema,
    EventProtectedSchema,
    EventPublicSchema
} from '../../../src/entities/event/event.access.schema.js';
import { EventUpdateInputSchema } from '../../../src/entities/event/event.crud.schema.js';
import {
    EventSuccessionErrorReason,
    EventSuccessorPublicSchema
} from '../../../src/entities/event/event.succession.schema.js';
import { createValidEvent } from '../../fixtures/event.fixtures.js';

const SUCCESSOR_ID = '6a2e4f1c-1b2d-4c3e-8f9a-0b1c2d3e4f5a';

/**
 * `createValidEvent()` ships a coordinates blob under `location`, which is not
 * the relation the access schemas declare; it is dropped, as the access tests
 * already do.
 */
const eventBase = () => {
    const { location: _location, ...event } = createValidEvent();
    return event;
};

describe('HOS-3086 event succession schemas', () => {
    it('keeps the raw succeededByEventId off the public and protected payloads', () => {
        // Arrange
        const event = { ...eventBase(), succeededByEventId: SUCCESSOR_ID };

        // Act
        const publicOut = EventPublicSchema.parse(event);
        const protectedOut = EventProtectedSchema.parse(event);

        // Assert
        expect(publicOut).not.toHaveProperty('succeededByEventId');
        expect(protectedOut).not.toHaveProperty('succeededByEventId');
    });

    it('exposes succeededByEventId on the admin payload', () => {
        // Act
        const field = EventAdminSchema.shape.succeededByEventId;

        // Assert
        expect(field.parse(SUCCESSOR_ID)).toBe(SUCCESSOR_ID);
        expect(field.parse(null)).toBeNull();
    });

    it('carries the resolved successor on the public payload', () => {
        // Arrange
        const event = {
            ...eventBase(),
            successor: { id: SUCCESSOR_ID, slug: 'fiesta-2028' }
        };

        // Act
        const publicOut = EventPublicSchema.parse(event);

        // Assert
        expect(publicOut.successor).toEqual({ id: SUCCESSOR_ID, slug: 'fiesta-2028' });
    });

    it('parses a public payload without a successor (additive field)', () => {
        // Arrange
        const event = eventBase();

        // Act
        const result = EventPublicSchema.safeParse(event);

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects a successor without a slug', () => {
        // Act
        const result = EventSuccessorPublicSchema.safeParse({ id: SUCCESSOR_ID, slug: '' });

        // Assert
        expect(result.success).toBe(false);
    });

    it('accepts linking and unlinking through the update payload', () => {
        // Act
        const link = EventUpdateInputSchema.safeParse({ succeededByEventId: SUCCESSOR_ID });
        const unlink = EventUpdateInputSchema.safeParse({ succeededByEventId: null });
        const invalid = EventUpdateInputSchema.safeParse({ succeededByEventId: 'not-a-uuid' });

        // Assert
        expect(link.success).toBe(true);
        expect(unlink.success).toBe(true);
        expect(invalid.success).toBe(false);
    });

    it('declares distinct typed reasons', () => {
        // Act
        const reasons = Object.values(EventSuccessionErrorReason);

        // Assert
        expect(reasons).toEqual([
            'EVENT_SUCCESSION_SELF_LINK',
            'EVENT_SUCCESSION_CYCLE',
            'EVENT_SUCCESSION_TARGET_NOT_FOUND',
            'EVENT_SUCCESSION_TOO_DEEP'
        ]);
    });
});
