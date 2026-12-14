/**
 * @file newsletter-content-type.enum.test.ts
 * @description Locks the default preferences shape for
 * `NewsletterContentTypeEnum`. The enum values are stored as JSONB keys on
 * `newsletter_subscribers.preferences` AND are persisted into
 * `newsletter_campaigns.contentType`, so any drift is a breaking change. The
 * wire values themselves and the generic schema cases are frozen by
 * `test/enums/enums.snapshot.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import {
    DEFAULT_NEWSLETTER_PREFERENCES,
    NewsletterContentTypeEnum
} from '../../src/enums/index.js';

describe('DEFAULT_NEWSLETTER_PREFERENCES', () => {
    it('opts every content type IN by default', () => {
        for (const value of Object.values(NewsletterContentTypeEnum)) {
            expect(DEFAULT_NEWSLETTER_PREFERENCES[value]).toBe(true);
        }
    });

    it('contains exactly the enum keys (no stale or extra entries)', () => {
        expect(Object.keys(DEFAULT_NEWSLETTER_PREFERENCES).sort()).toEqual(
            Object.values(NewsletterContentTypeEnum).sort()
        );
    });
});
