import { MAIL_DELIVERY_EVENT_VALUES, MAIL_DELIVERY_REASON_VALUES } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    MAIL_DELIVERY_EVENTS,
    MAIL_DELIVERY_REASONS
} from '../src/schemas/email-outbox/mail_delivery_event.dbschema.ts';

describe('HOS-3771 the outgoing-mail vocabulary copies in @repo/schemas match @repo/db', () => {
    it('keeps the delivery events in parity', () => {
        // Arrange
        const expected = [...MAIL_DELIVERY_EVENTS];
        // Act
        const actual = MAIL_DELIVERY_EVENT_VALUES;
        // Assert
        expect(actual).toEqual(expected);
    });

    it('keeps the delivery reason codes in parity', () => {
        // Arrange
        const expected = [...MAIL_DELIVERY_REASONS];
        // Act
        const actual = MAIL_DELIVERY_REASON_VALUES;
        // Assert
        expect(actual).toEqual(expected);
    });
});
