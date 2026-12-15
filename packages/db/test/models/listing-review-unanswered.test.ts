/**
 * HOS-2707: `listingReviewUnansweredConditions` renders a NOT EXISTS over the
 * vertical's OWN reply table (a venue review must never be matched against the
 * experience or accommodation reply table) and filters out purged listings.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { listingReviewUnansweredConditions } from '../../src/models/listing/listing-review-unanswered';

const dialect = new PgDialect();
const render = (vertical: 'venue' | 'experience') =>
    listingReviewUnansweredConditions({ vertical })
        .map((condition) => dialect.sqlToQuery(condition).sql)
        .join(' AND ');

describe.each([
    ['venue', 'venue_review_replies', 'venue_reviews', 'experience_review_replies'],
    ['experience', 'experience_review_replies', 'experience_reviews', 'venue_review_replies']
] as const)('listingReviewUnansweredConditions(%s)', (vertical, replies, reviews, foreign) => {
    it('excludes reviews with a LIVE reply from its own reply table only', () => {
        const sql = render(vertical);
        expect(sql).toContain(`"${replies}"`);
        expect(sql).toContain(`"${reviews}"."id"`);
        expect(sql).toContain('"live_reply"."deleted_at" IS NULL');
        expect(sql).not.toContain(foreign);
        expect(sql).not.toContain('accommodation_review_replies');
    });

    it('also hides reviews of a purged listing', () => {
        expect(render(vertical)).toContain('purged_listing');
    });
});
