/**
 * @file destinos-detail-counts.test.ts
 * @description Source-based assertions for T-045: real accommodation and event
 * counts on the destination detail catch-all page.
 *
 * Verifies that the page issues parallel count queries and renders the stat
 * values in the sidebar (no more TODO placeholder).
 *
 * Astro components cannot be rendered in Vitest — we assert against source text.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_DIR = resolve(__dirname, '../../src');

const src = readFileSync(resolve(SRC_DIR, 'pages/[lang]/destinos/[...path].astro'), 'utf8');

describe('destinos/[...path].astro — real counts (T-045)', () => {
    describe('Parallel data fetching', () => {
        it('uses Promise.all for parallel queries', () => {
            expect(src).toContain('Promise.all');
        });

        it('fetches accommodation count separately from preview list', () => {
            // The page should call getByDestination twice (preview + count)
            const occurrences = (src.match(/getByDestination/g) ?? []).length;
            expect(occurrences).toBeGreaterThanOrEqual(2);
        });

        it('fetches events for the destination using destinationId filter', () => {
            expect(src).toContain('destinationId: destId');
        });
    });

    describe('Count variables', () => {
        it('declares accCount variable', () => {
            expect(src).toContain('accCount');
        });

        it('declares eventsCount variable', () => {
            expect(src).toContain('eventsCount');
        });

        it('extracts the total count via the extractTotal helper', () => {
            // The page now uses extractTotal which handles both pagination.total
            // and bare-array length fallbacks for endpoints (like accommodations
            // by destination) that don't ship pagination metadata.
            expect(src).toContain('extractTotal(');
        });
    });

    describe('Sidebar rendering', () => {
        it('delegates the sidebar to DestinationStatsCard', () => {
            expect(src).toContain('DestinationStatsCard');
            expect(src).toContain('<DestinationStatsCard');
        });

        it('shows the counts and quick links once per width, near the top up to 1024px', () => {
            const access = src.indexOf('<DestinationMobileAccess');
            expect(access).toBeGreaterThan(src.indexOf('</figure>'));
            expect(access).toBeLessThan(src.indexOf('<!-- Description'));
            expect(src).toMatch(
                /@media \(max-width: 1024px\) \{\s*\.dest-sidebar > :global\(\.dest-stats-card\),\s*\.dest-sidebar > :global\(\.dest-cta-card\) \{\s*display: none;/
            );
        });

        it('feeds the stats card with locally derived counts as fallback', () => {
            // When the dedicated stats endpoint fails, the page falls back to
            // accCount / eventsCount / attractions.length to keep the sidebar populated.
            expect(src).toContain('accommodationsCount: accCount');
            expect(src).toContain('eventsCount');
            expect(src).toContain('attractionsCount');
        });

        it('does NOT have a TODO placeholder for stats anymore', () => {
            expect(src).not.toContain('statsPlaceholder');
        });

        it('does NOT inline the i18n keys for stat labels (delegated to component)', () => {
            // Stat labels are owned by DestinationStatsCard; the page should not
            // duplicate them.
            expect(src).not.toContain("t('destinations.detail.accommodationsCount'");
            expect(src).not.toContain("t('destinations.detail.eventsCount'");
        });
    });

    describe('New section components are wired', () => {
        it('imports DestinationGallery and DestinationReviewsSection (which encapsulates RatingBreakdown)', () => {
            expect(src).toContain('DestinationGallery');
            expect(src).toContain('DestinationReviewsSection');
        });

        it('imports DestinationFaqAccordion (SPEC-158) and DestinationClimateCard (SPEC-215)', () => {
            expect(src).toContain('DestinationFaqAccordion');
            expect(src).toContain('DestinationClimateCard');
        });

        it('wires the FAQ accordion + FAQPage JSON-LD behind a faqs guard (SPEC-158)', () => {
            expect(src).toContain('toDestinationFaqs');
            expect(src).toContain('FAQPageJsonLd');
            expect(src).toContain('remainingFaqs.length > 0');
        });

        it('fetches aggregated stats via destinationsApi.getStats', () => {
            expect(src).toContain('destinationsApi.getStats');
        });
    });

    describe('thin-content noindex (HOS-117 T-006/T-018)', () => {
        it('computes isThinContent via the outage-aware predicate fed from stats', () => {
            expect(src).toContain('const isThinContent = resolveDestinationNoindex({');
            expect(src).toContain('accommodationsCount: stats.accommodationsCount');
            expect(src).toContain('attractionsCount: stats.attractionsCount');
            expect(src).toContain('eventsCount: stats.eventsCount');
        });

        it('passes noindex={isThinContent} into DetailLayout', () => {
            expect(src).toContain('noindex={isThinContent}');
        });
    });

    describe('HOS-1386: a failed read must not de-index the page', () => {
        it('feeds the noindex decision through the outage-aware predicate', () => {
            expect(src).toContain('resolveDestinationNoindex({');
            expect(src).toContain('reads: countReads');
            expect(src).toContain('countReads = { accResult, eventsResult, statsResult };');
            expect(src).toContain('countReads = null;');
            expect(src).not.toMatch(/=\s*isThinDestination\(/);
            // the cities fetch degrades the cache but is not a count read
            expect(src).not.toMatch(/countReads\s*=\s*\{[^}]*citiesResult/);
        });
    });

    describe('HOS-3154: a department is indexable via its child cities', () => {
        it('identifies the department level from the destination type', () => {
            expect(src).toContain("dest.destinationType === 'DEPARTMENT'");
        });

        it('fetches the department child cities gated on isDepartment', () => {
            expect(src).toMatch(/isDepartment\s*\?/);
            expect(src).toContain('departmentCitiesResult');
        });

        it('passes the hierarchy to the shared noindex predicate', () => {
            expect(src).toContain('destinationType: dest.destinationType');
            expect(src).toContain('childCityCounts: departmentCityCounts');
        });
    });
});
