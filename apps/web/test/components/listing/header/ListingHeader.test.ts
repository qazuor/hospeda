/**
 * @file ListingHeader.test.ts
 * @description Source-level tests of the shared listing header (HOS-2579 §6.3,
 * AC-8, AC-10, AC-11, AC-12). Migrated from `DetailHeader.test.ts` and
 * `VenueDetailHeader.open-now.test.ts` when the three vertical headers were
 * folded into `components/listing/header/`.
 *
 * Vitest cannot render `.astro` in this repo (see
 * `test/components/account/PartnerMentionsSection.test.ts`), so these read the
 * SOURCE. What each vertical passes in is decided by the pure builders and is
 * covered, executed, in `test/lib/listing-header/build-listing-header.test.ts`.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../../../src');
const read = (relative: string): string => readFileSync(resolve(SRC, relative), 'utf8');

const HEADER = read('components/listing/header/ListingHeader.astro');
const BADGES = read('components/listing/header/ListingHeaderBadges.astro');
const ACTIONS = read('components/listing/header/ListingHeaderActions.astro');
const LOCATION = read('components/listing/header/ListingLocationLine.astro');
const OPEN_NOW = read('components/listing/header/ListingOpenNowSlot.astro');
/** Template only: after the frontmatter fence, before `<style>`. */
const markup = (src: string): string => (src.split('\n---\n')[1] ?? '').split('<style>')[0] ?? '';
/** Every `@media (max-width: 767px)` block of a component's `<style>`, joined. */
const mobileStyles = (src: string): string =>
    (src.match(/@media \(max-width: 767px\) \{[\s\S]*?\n {4}\}/g) ?? []).join('\n');
const phoneStyles = (src: string): string =>
    src.match(/@media \(width < 640px\)[\s\S]*?(?=@media|<\/style>)/)?.[0] ?? '';

const PAGES = {
    accommodation: read('pages/[lang]/alojamientos/[slug].astro'),
    venue: read('pages/[lang]/comer-y-salir/[slug].astro'),
    experience: read('pages/[lang]/experiencias/[slug].astro')
} as const;

describe('the three detail pages share one header (AC-8)', () => {
    it.each(Object.entries(PAGES))('%s imports ListingHeader and its builder', (_v, page) => {
        expect(page).toContain(
            "import ListingHeader from '@/components/listing/header/ListingHeader.astro';"
        );
        expect(page).toContain("from '@/lib/listing-header/build-listing-header'");
        expect(page).toContain('<ListingHeader {...headerProps} />');
    });

    it.each([
        'components/accommodation/DetailHeader.astro',
        'components/venue/VenueDetailHeader.astro',
        'components/experience/ExperienceHero.astro'
    ])('%s no longer exists', (relative) => {
        expect(existsSync(resolve(SRC, relative))).toBe(false);
    });
});

describe('ListingHeader frame', () => {
    it('wraps rating chips without breaking review or bookmark phrases', () => {
        expect(HEADER).toMatch(
            /\.listing-header__rating\s*\{[^}]*flex-wrap: wrap;[^}]*gap: var\(--space-2/
        );
        for (const chip of ['reviews-count', 'bookmark-count']) {
            expect(HEADER).toMatch(
                new RegExp(`\\.listing-header__${chip}\\s*\\{[^}]*white-space: nowrap;`)
            );
        }
        expect(mobileStyles(HEADER)).toMatch(
            /\.listing-header__bookmark-count--after-rating\s*\{[^}]*border-left: 0;/
        );
    });
    it('keeps every WaveHeader compact hook the old headers used (AC-12)', () => {
        const all = [HEADER, BADGES, LOCATION].map(markup).join('\n');
        for (const cls of [
            'wh-compact-hide',
            'wh-compact-row',
            'wh-compact-title',
            'wh-compact-demote',
            'wh-compact-hide-mobile'
        ]) {
            expect(all, cls).toContain(cls);
        }
        expect(markup(HEADER)).toMatch(/class="listing-header__back-row wh-compact-hide"/);
        expect(markup(HEADER)).toMatch(/<h1 class="listing-header__title wh-compact-title">/);
        expect(markup(LOCATION)).toContain('listing-header__location wh-compact-demote');
    });

    it('renders exactly one <h1>, the title', () => {
        expect(markup(HEADER).match(/<h1\b/g)).toHaveLength(1);
    });

    it('hides the back row only with the gallery opt-in, below 768px', () => {
        expect(HEADER).toContain("'listing-header--mobile-gallery': hasMobileGalleryControls");
        expect(mobileStyles(HEADER)).toMatch(
            /\.listing-header--mobile-gallery \.listing-header__back-row\s*\{\s*display: none/
        );
    });

    it('uses the h3 step for the phone title and an ellipsised body line in compact', () => {
        expect(phoneStyles(HEADER)).toMatch(
            /\.listing-header--mobile-gallery \.listing-header__title\s*\{\s*font-size: var\(--text-h3/
        );
        expect(mobileStyles(HEADER)).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header--mobile-gallery \.listing-header__title,\s*:global\(\.wave-header--compact\) \.listing-header__title\s*\{[^}]*font-size: var\(--text-body, 1rem\);[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/
        );
        expect(mobileStyles(HEADER)).toMatch(
            /:global\(\.wave-header\.wave-header--compact \.wave-header__content:has\(\.listing-header--mobile-gallery\)\)\s*\{[^}]*padding-top: var\(--space-3, 12px\);/
        );
    });

    it('gives the title a row of its own: no grid column shares it (HOS-2761)', () => {
        expect(HEADER).not.toContain('grid-template-areas');
        expect(HEADER).toMatch(
            /\.listing-header__main\s*\{[^}]*display: flex;[^}]*flex-direction: column;/
        );
        expect(markup(HEADER)).toMatch(
            /<\/h1>\s*<div class="listing-header__info">[\s\S]*?<ListingLocationLine[\s\S]*?listing-header__meta[\s\S]*?<ListingHeaderActions[\s\S]*?<\/div>/
        );
    });

    it('keeps the actions next to the text on desktop, not at the far edge (HOS-2761)', () => {
        const desktop = HEADER.match(/@media \(min-width: 768px\) \{[\s\S]*?\n {4}\}/)?.[0] ?? '';
        expect(desktop).toMatch(
            /\.listing-header__info > :global\(\.listing-header__actions\)\s*\{[^}]*border-inline-start: 1px solid var\(--border\);/
        );
        const expanded = HEADER.split('/* ---- Compact band')[0] ?? '';
        expect(expanded).not.toMatch(
            /listing-header__actions[^{]*\{[^}]*margin-inline-start: auto/
        );
    });

    it('compacts desktop to one row with a one-line title and no meta (HOS-2761)', () => {
        const compact =
            HEADER.match(/\/\* ---- Compact band, desktop[\s\S]*?(?=\/\* ---- Below 768px)/)?.[0] ??
            '';
        expect(compact).toMatch(
            /:global\(\.wave-header\.wave-header--compact\) \.listing-header__main\s*\{[^}]*flex-wrap: nowrap;/
        );
        expect(compact).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__title\s*\{[^}]*min-width: 0;[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/
        );
        expect(compact).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__meta\s*\{\s*display: none;/
        );
        // In the band the actions take the free space at the end, never the title's.
        expect(compact).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__info > :global\(\.listing-header__actions\)\s*\{\s*margin-inline-start: auto;/
        );
    });

    it('compacts mobile to ONE row: the info line leaves the band (HOS-2761)', () => {
        expect(mobileStyles(HEADER)).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__info\s*\{\s*display: none;/
        );
        expect(mobileStyles(HEADER)).toMatch(
            /:global\(\.wave-header\.wave-header--compact\) \.listing-header__main\s*\{[^}]*flex-direction: column;[^}]*gap: 0;/
        );
    });
});

describe('small-screen header layout (CARD-022)', () => {
    const smallScreenStyles =
        HEADER.match(/@media \(width < 640px\)[\s\S]*?(?=@media|<\/style>)/)?.[0] ?? '';

    it('stacks the info line in one column on phones', () => {
        expect(smallScreenStyles).toMatch(
            /\.listing-header__info\s*\{[^}]*flex-direction: column;[^}]*align-items: flex-start;/
        );
    });

    it('keeps stars, score and review count together without shrinking the stars', () => {
        expect(smallScreenStyles).toMatch(
            /\.listing-header__rating\s*\{[^}]*flex-wrap: nowrap;[^}]*white-space: nowrap;/
        );
        expect(smallScreenStyles).toMatch(
            /\.listing-header__rating > :global\(\.rating-stars\)\s*\{[^}]*flex-shrink: 0;/
        );
        expect(smallScreenStyles).toMatch(
            /\.listing-header__reviews-count\s*\{[^}]*white-space: nowrap;/
        );
    });

    it('places bookmarks below the rating without a divider or clipping the second line', () => {
        expect(smallScreenStyles).toMatch(
            /\.listing-header__meta\s*\{[^}]*flex-direction: column;[^}]*align-items: flex-start;[^}]*max-height: none;/
        );
        expect(smallScreenStyles).toMatch(
            /\.listing-header__bookmark-count--after-rating\s*\{[^}]*border-left: 0;[^}]*padding-left: 0;[^}]*margin-left: 0;/
        );
    });
});

describe('rating and bookmark count (AC-10)', () => {
    it('renders the rating through RatingStars (sm, with value) plus the count', () => {
        expect(HEADER).toContain(
            "import RatingStars from '@/components/shared/ui/RatingStars.astro';"
        );
        expect(HEADER).toMatch(/<RatingStars rating=\{rating\.average\} size="sm" showValue \/>/);
        expect(HEADER).toContain("tPlural('review.list.totalReviews', rating.count");
    });

    it('renders no rating element without reviews', () => {
        expect(HEADER).toContain('const showsRating = rating !== null && rating.count > 0;');
        expect(HEADER).toMatch(/\{showsRating && rating && \(/);
    });

    it('draws no hand-made stars and no text heart', () => {
        expect(HEADER).not.toContain('StarIcon');
        expect(HEADER).not.toMatch(/♥|&#9829;/);
    });

    it('marks the bookmark count with a decorative FavoriteIcon and keeps the number as text', () => {
        const count =
            HEADER.match(/<span[\s\S]*?data-testid="bookmark-count"[\s\S]*?<\/span>/)?.[0] ?? '';
        expect(count).toMatch(/<FavoriteIcon[\s\S]*?aria-hidden="true"/);
        expect(count).toContain("tPlural('accommodations.detail.bookmark_count', bookmarkCount)");
        expect(HEADER).toMatch(/bookmarkCount\s*!==\s*undefined/);
    });
});

describe('actions (AC-11)', () => {
    it('shows a share button on every vertical (ShareButtons, icon-only)', () => {
        expect(ACTIONS).toContain(
            "import { ShareButtons } from '@/components/ShareButtons.client';"
        );
        const share = ACTIONS.match(/<ShareButtons[\s\S]*?\/>/)?.[0] ?? '';
        expect(share).toContain('client:visible');
        expect(share).toContain('url={share.url}');
        expect(share).toContain('campaign={share.campaign}');
        expect(share).toMatch(/appearance="icon(-overlay)?"/);
        // Not behind any vertical condition.
        expect(ACTIONS).not.toMatch(/\{vertical === [^}]*<ShareButtons/);
    });

    it('renders compare only when the builder passes it (accommodation only)', () => {
        expect(ACTIONS).toMatch(/\{compare && \(\s*<DetailCompareButton/);
        expect(ACTIONS).toContain('compare ? await readComparePlan()');
        expect(ACTIONS).toMatch(/<DetailCompareButton[^>]*\{\.\.\.comparePlan\}/);
    });

    it('mounts the shared FavoriteButton for the vertical entity type', () => {
        expect(ACTIONS).toMatch(
            /<FavoriteButton[\s\S]*?client:load[\s\S]*?entityType=\{FAVORITE_ENTITY_TYPES\[vertical\]\}/
        );
        expect(ACTIONS).toContain("accommodation: 'ACCOMMODATION'");
        expect(ACTIONS).toContain("venue: 'VENUE'");
        expect(ACTIONS).toContain("experience: 'EXPERIENCE'");
    });

    it('hides the whole cluster below 768px: the mobile dock carries it (HOS-2761)', () => {
        expect(mobileStyles(ACTIONS)).toMatch(/\.listing-header__actions\s*\{\s*display: none;/);
        // Not gated on the gallery opt-in any more: the dock is on every listing page.
        expect(ACTIONS).not.toContain('mobile-gallery');
        expect(ACTIONS).not.toContain('gallery-duplicate');
    });

    it('keeps one shape for every viewer: the favorite quota is a badge, never stacked (HOS-2761)', () => {
        expect(ACTIONS).toMatch(
            /\.listing-header__favorite :global\(\.listing-header__favorite-btn \+ span\[aria-hidden="true"\]\)\s*\{[^}]*position: absolute;/
        );
        expect(ACTIONS).toMatch(
            /\.listing-header__actions :global\(\.listing-header__favorite-btn\),\s*\.listing-header__share :global\(\.listing-header__share-btn button\),\s*\.listing-header__actions :global\(\.listing-header__compare-btn\)\s*\{\s*height: var\(--listing-action-size\);/
        );
    });

    it('puts compare last, so its late chip shifts no sibling (HOS-2761)', () => {
        expect(markup(ACTIONS)).toMatch(
            /<FavoriteButton[\s\S]*?<ShareButtons[\s\S]*?<DetailCompareButton/
        );
    });
});

describe('badges', () => {
    it('puts every badge on the shared listing-header-badge contract', () => {
        expect(BADGES).toContain('class="listing-header__badges listing-header-badges');
        expect(BADGES).toContain('<span class="featured-badge listing-header-badge">');
        expect(BADGES).toContain(
            '<span class="featured-badge featured-badge--info listing-header-badge">'
        );
        // HOS-2962: «Nuevo» is exactly production: forest fill via getBadgeStatusColor, sentence case (HOS-2962).
        expect(BADGES).toContain(
            'class="listing-header__status-pill listing-header-badge listing-header-badge--new"'
        );
        expect(BADGES).toContain('style={newStyle}');
        expect(BADGES).toMatch(/<AccommodationTypeBadge[\s\S]*?class="listing-header-badge"/);
        expect(BADGES).toContain('<TypeBadge label={badge.label} class="listing-header-badge">');
        // The real per-type icon from @repo/icons rides in the badge (HOS-2962).
        expect(BADGES).toContain('getVenueTypeIcon({ type: badge.venueType })');
        expect(BADGES).toContain('getExperienceTypeIcon({ type: badge.experienceType })');
        expect(BADGES).toContain('<Fragment slot="icon">');
    });

    it('shows open-now in the badge row from 768px, next to the location below (HOS-2761)', () => {
        expect(markup(BADGES)).toMatch(
            /<ListingOpenNowSlot placement="row" locale=\{locale\} openingHours=\{badge\.openingHours\} \/>/
        );
        expect(markup(HEADER)).toMatch(
            /<div class="listing-header__place">[\s\S]*?<ListingLocationLine[\s\S]*?<ListingOpenNowSlot\s+placement="place"/
        );
        expect(mobileStyles(OPEN_NOW)).toMatch(
            /\.listing-header__open-now--row\s*\{\s*display: none;/
        );
        expect(OPEN_NOW).toMatch(
            /@media \(min-width: 768px\) \{\s*\.listing-header__open-now--place\s*\{\s*display: none;/
        );
        // The place line never wraps the badge under the location.
        expect(HEADER).toMatch(/\.listing-header__place\s*\{[^}]*flex-wrap: nowrap;/);
    });

    it('drops the open-now width reserve in the compact band: no gap before the title (HOS-2761)', () => {
        expect(OPEN_NOW).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__open-now--row\s*\{\s*min-width: 0;/
        );
    });

    it('collapses the badge row in the mobile compact state', () => {
        expect(BADGES).toContain('listing-header-badges wh-compact-hide-mobile');
    });

    it('mounts the open-now island in a reserved, CLS-free slot (HOS-2257)', () => {
        expect(markup(OPEN_NOW)).toMatch(
            /data-open-now-slot=\{placement\}\s*>\s*<VenueOpenNowBadge client:idle locale=\{locale\} openingHours=\{openingHours\} variant="inline" \/>/
        );
        expect(OPEN_NOW).toMatch(
            /\.listing-header__open-now \{[^}]*min-height: var\(--listing-badge-height, 1\.75rem\);/
        );
        expect(OPEN_NOW).toMatch(/\.listing-header__open-now--row \{\s*min-width: 9\.5rem;/);
        expect(OPEN_NOW).toMatch(/\.listing-header__open-now--place \{\s*min-width: 7\.5rem;/);
        expect(BADGES + OPEN_NOW).not.toContain('computeOpenNowStatus');
    });
});

describe('location line (AC-9)', () => {
    it('links to the destination when there is an href, plain text with LocationIcon otherwise', () => {
        expect(LOCATION).toContain('<LocationIcon size={16} weight="fill" aria-hidden="true" />');
        expect(LOCATION).toMatch(/\{location\.href \? \(\s*<a href=\{location\.href\}/);
        expect(LOCATION).toContain(
            '<span class="listing-header__location-text">{location.name}</span>'
        );
    });
});
