/**
 * @file ExternalReputation.astro.test.ts
 * @description Source-level invariants for the public "Lo que dicen en otras
 * plataformas" block.
 *
 * An `.astro` component cannot be rendered under vitest, so what is left here
 * is a static guard. It intentionally asserts only real invariants:
 *
 * 1. Every outbound link must pass through `resolvePlatformHref`, which applies
 *    the HOS-592 scheme allow-list. A raw third-party URL must never reach an
 *    `href`.
 * 2. The section is signal-gated through `selectVisibleReputationItems`, so an
 *    all-empty block renders nothing (H-133).
 * 3. The TTL note stays gated by `hasAggregate`, so it cannot claim a score
 *    that is not there.
 * 4. The retired subtitle and "why only Google" explainer are gone.
 *
 * Behaviour of the underlying predicates is covered by
 * `test/lib/external-reputation-visibility.test.ts`, which can execute.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The per-platform score row lives in ExternalReputationSummaryRow.astro, so
// the block is checked as the two files together.
const componentSrc = ['ExternalReputation.astro', 'ExternalReputationSummaryRow.astro']
    .map((file) =>
        readFileSync(resolve(__dirname, '../../../src/components/accommodation', file), 'utf8')
    )
    .join('\n');

describe('ExternalReputation.astro', () => {
    describe('Outbound links (HOS-592 allow-list)', () => {
        it('resolves every platform href through resolvePlatformHref', () => {
            expect(componentSrc).toContain('resolvePlatformHref({ item })');
        });

        it('never puts an unresolved raw URL into an href', () => {
            // A stored third-party URL may carry `javascript:` / `data:`; the
            // only values allowed into an href are the allow-listed results.
            expect(componentSrc).not.toContain('href={item.url}');
            expect(componentSrc).not.toContain('href={item.deepLink}');
            expect(componentSrc).toContain('href={deepLinkHref}');
            expect(componentSrc).toContain('href={pillHref}');
            expect(componentSrc).toContain('href={googleHref}');
        });

        it('renders nothing at all when every platform is empty', () => {
            expect(componentSrc).toContain(
                'selectVisibleReputationItems({ items: configuredItems })'
            );
            expect(componentSrc).toContain('if (items.length === 0) {');
        });
    });

    describe('Block structure', () => {
        it('uses the redesigned title and drops the subtitle', () => {
            expect(componentSrc).toContain('external-reputation.section.title');
            expect(componentSrc).not.toContain('external-reputation.section.subtitle');
        });

        it('renders summary rows and link-only pills through the predicates', () => {
            expect(componentSrc).toContain('selectSummaryReputationItems({ items })');
            expect(componentSrc).toContain('selectLinkOnlyReputationItems({ items })');
            expect(componentSrc).toContain('external-reputation.aggregate.reviewsCountOn');
            expect(componentSrc).toContain('external-reputation.alsoOn');
        });

        it('renders the scores (Google last), then the Google cards, CTA and pills', () => {
            // Read the block alone: the order is a property of its template.
            const blockSrc = readFileSync(
                resolve(
                    __dirname,
                    '../../../src/components/accommodation/ExternalReputation.astro'
                ),
                'utf8'
            );
            const markers = [
                'summaryItems.map(',
                '<ExternalReviews',
                'href={googleHref}',
                'styles.alsoOn'
            ];
            const positions = markers.map((marker) => blockSrc.indexOf(marker));

            expect(positions.every((position) => position >= 0)).toBe(true);
            expect([...positions].sort((a, b) => a - b)).toEqual(positions);
            expect(blockSrc).toContain('orderSummaryItemsGoogleLast({');
            expect(blockSrc).toContain('resolvePlatformHref({ item: googleItem })');
        });

        it('gives Google a single link while its reviews are shown', () => {
            const blockSrc = readFileSync(
                resolve(
                    __dirname,
                    '../../../src/components/accommodation/ExternalReputation.astro'
                ),
                'utf8'
            );

            expect(blockSrc).toContain(
                'const showGoogleCta = showReviewsBlock && googleHref != null;'
            );
            expect(blockSrc).toContain("showLink={!(showGoogleCta && item.platform === 'GOOGLE')}");
            expect(blockSrc).toContain("(item) => !(showGoogleCta && item.platform === 'GOOGLE')");
        });

        it('removes the "why only Google" explainer', () => {
            expect(componentSrc).not.toContain('external-reputation.snippets.googleOnly');
        });
    });

    describe('TTL note is gated by hasAggregate', () => {
        it('requires hasAggregate({ item }) in the googleItemTtlExpired computation', () => {
            expect(componentSrc).toContain('hasAggregate({ item })');
            expect(componentSrc).toContain('isGoogleTtlExpired(item)');
        });

        it('only shows the TTL note in the reviews block', () => {
            expect(componentSrc).toContain('googleItemTtlExpired != null');
            expect(componentSrc).toContain('showReviewsBlock');
            expect(componentSrc).toContain('external-reputation.snippets.ttlExpired');
        });
    });
});

const readPage = (page: string): string =>
    readFileSync(
        new URL(`../../../src/pages/[lang]/${page}/[slug].astro`, import.meta.url),
        'utf8'
    );

it.each([
    ['comer-y-salir', 'venue'],
    ['experiencias', 'experience']
])('renders the shared reputation block on %s using its own public endpoint', (page, vertical) => {
    const source = readPage(page);
    expect(source).toContain(
        `getListingExternalReputation({ vertical: '${vertical}', listingId: ${vertical}.id })`
    );
    expect(source).toMatch(
        /<ExternalReputation\s+reputationData=\{reputation.ok \? reputation.data :/
    );
});

it.each([
    ['comer-y-salir', '<VenueReviewsPreview'],
    ['experiencias', '<ExperienceReviews']
])('places the reputation block inside the reviews slot, after the reviews preview, on %s', (page, previewTag) => {
    // Strip HTML, JSX-expression and line comments so a commented-out invocation never counts as markup.
    const source = readPage(page)
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
    const slotStart = source.indexOf('<ListingDetailSlot name="reviews"');
    expect(slotStart, 'the page declares a reviews slot').toBeGreaterThanOrEqual(0);
    const slotEnd = source.indexOf('</ListingDetailSlot>', slotStart);
    expect(slotEnd, 'the reviews slot is closed').toBeGreaterThan(slotStart);
    const slot = source.slice(slotStart, slotEnd);

    const previewIndex = slot.indexOf(previewTag);
    const reputationIndex = slot.indexOf('<ExternalReputation');

    expect(previewIndex, 'the reviews preview sits inside the reviews slot').toBeGreaterThan(-1);
    expect(reputationIndex, 'ExternalReputation sits inside the reviews slot').toBeGreaterThan(-1);
    expect(previewIndex).toBeLessThan(reputationIndex);
    expect(reputationIndex).toBeLessThan(slot.length);
    // One block per page: a second copy outside the slot would still pass the checks above.
    expect(source.match(/<ExternalReputation\b/g)).toHaveLength(1);
});
