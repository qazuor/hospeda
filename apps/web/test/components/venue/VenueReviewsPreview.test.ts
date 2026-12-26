/**
 * @file VenueReviewsPreview.test.ts
 * @description Source-read guards for the per-dimension averages block
 * (HOS-1866 / 6.6, TEST:6.6:3). `.astro` components cannot be rendered by this
 * app's Vitest, and the decisions live in `resolveDimensionAverages` (covered
 * in `test/lib/venue/review-dimensions-view.test.ts`). These assertions prove
 * the component consumes that list, hides the block when it is empty, and does
 * not hardcode dimension ids, labels, types or business lines.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
    resolve(__dirname, '../../../src/components/venue/VenueReviewsPreview.astro'),
    'utf8'
);

describe('VenueReviewsPreview.astro — dimension averages (TEST:6.6:3, AC:6:10)', () => {
    const block = readFileSync(
        resolve(__dirname, '../../../src/components/listing/ReviewDimensionAverages.astro'),
        'utf8'
    );

    it('hands the dimensionRatings prop to the shared block', () => {
        expect(src).toContain('dimensionRatings: readonly ResolvedDimensionAverage[]');
        expect(src).toMatch(/<ReviewDimensionAverages\b[^>]*dimensionRatings=\{dimensionRatings\}/);
    });

    it('renders nothing for the block when the list is empty', () => {
        expect(block).toContain('dimensionRatings.length > 0 &&');
    });

    it('uses the label key and vote count the helper resolved', () => {
        expect(block).toContain('dimensionRatings.map((dimension) =>');
        expect(block).toContain('t(dimension.labelKey)');
        expect(block).toContain("tPlural('review.dimensionAverages.votes', dimension.count)");
    });

    it('never hardcodes a dimension id, label key, type or business line', () => {
        expect(src).not.toMatch(/[=!]==?\s*['"](food|service|ambiance|value)['"]/);
        expect(src).not.toContain('review.dimensions.food');
        expect(src).not.toContain("'BOLICHE'");
        expect(src).not.toContain("'RESTAURANT'");
        expect(src).not.toContain('.businessLines');
    });

    it('always renders the section h2, with an empty state at 0 reviews (HOS-2604, AC-25)', () => {
        // The reviews slot must open with an <h2> even when the venue has no
        // reviews; an early return left the review form's <h3> as its first heading.
        const frontmatter = src.split('---')[1] ?? '';
        expect(frontmatter).not.toMatch(/\breturn\b/);
        expect(frontmatter).not.toContain('reviewsCount');
        const markup = src.split('---').slice(2).join('---');
        const firstHeading = markup.match(/<h([1-6])\b/);
        expect(firstHeading?.[1]).toBe('2');
        // CARD-052 H-8: one invitation is the empty state, not a second paragraph.
        expect(markup).not.toMatch(/t\(\s*'venue\.detail\.reviews\.empty'/);
        const page = readFileSync(
            resolve(__dirname, '../../../src/pages/[lang]/comer-y-salir/[slug].astro'),
            'utf8'
        );
        expect(page).toMatch(
            /<ListingDetailSlot name="reviews">\s*<VenueReviewsPreview\b[^>]*>[\s\S]*?<ListingReviewForm\b[^>]*empty=\{totalReviews === 0\}[^>]*\/>\s*<\/PreviewInert>\s*<\/section>\s*<\/ListingDetailSlot>/
        );
    });

    it('styles the block with design tokens, not Tailwind', () => {
        expect(src).toContain('var(--core-card)');
        expect(src).toContain('var(--core-muted-foreground)');
        expect(src).toContain('var(--rating-star)');
        expect(src).not.toMatch(/class="[^"]*\b(bg-|text-|p-|m-|flex-|grid-)\w/);
    });
});

describe('VenueReviewsPreview.astro — owner reply (HOS-2707)', () => {
    it('shows a review reply only when it carries text, with the shared labels', () => {
        expect(src).toContain('review.reply?.content && (');
        expect(src).toContain('data-review-reply');
        expect(src).toContain("t('review.ownerReply.label')");
        expect(src).toContain("t('review.ownerReply.edited')");
    });

    it('renders the reply text as plain text (no raw HTML), under the review content', () => {
        expect(src).toContain('{review.reply.content}</p>');
        expect(src).not.toMatch(/set:html=\{review\.reply/);
        expect(src.indexOf('venue-detail__review-content">{review.content}')).toBeLessThan(
            src.indexOf('data-review-reply')
        );
    });
});
