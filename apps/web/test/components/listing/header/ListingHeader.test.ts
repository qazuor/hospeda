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
const CRUMB_ROW = read('components/listing/header/ListingBreadcrumbRow.astro');
const WAVE = read('components/shared/ui/WaveHeader.astro');
const DETAIL_LAYOUT = read('layouts/DetailLayout.astro');
const THEMES = read('styles/css-var-themes.css');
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
        expect(page).toMatch(/<ListingHeader \{\.\.\.headerProps\}/);
    });

    it.each([
        'components/accommodation/DetailHeader.astro',
        'components/venue/VenueDetailHeader.astro',
        'components/experience/ExperienceHero.astro'
    ])('%s no longer exists', (relative) => {
        expect(existsSync(resolve(SRC, relative))).toBe(false);
    });
});

describe('ListingHeader extra action slot', () => {
    it('takes «Seguir» out of the compact band, which stays two lines (HOS-2987)', () => {
        expect(HEADER).toMatch(
            /<div class="listing-header__extra">\s*<slot name="actions" \/>\s*<\/div>/
        );
        expect(HEADER).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__extra \{\s*display: none;/
        );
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
            'wh-compact-demote'
        ]) {
            expect(all, cls).toContain(cls);
        }
        expect(markup(HEADER)).toMatch(/class="listing-header__meta wh-compact-hide"/);
        expect(markup(HEADER)).toMatch(
            /<h1 class="listing-header__title wh-compact-title"(?: lang=\{titleLang\})?>/
        );
        expect(markup(LOCATION)).toContain('listing-header__location wh-compact-demote');
    });

    it('renders exactly one <h1>, the title', () => {
        expect(markup(HEADER).match(/<h1\b/g)).toHaveLength(1);
    });

    it('no longer renders the back button: it lives on the breadcrumb line (HOS-2987)', () => {
        expect(markup(HEADER)).not.toContain('HeaderBackButton');
        expect(markup(HEADER)).not.toContain('listing-header__back-row');
        expect(HEADER).not.toContain('listing-header__back-row');
    });

    it('uses the h3 step for the phone title when the page opens with a gallery', () => {
        expect(phoneStyles(HEADER)).toMatch(
            /\.listing-header--mobile-gallery \.listing-header__title\s*\{\s*font-size: var\(--text-h3/
        );
    });

    it('raises the expanded title to 3rem max and gives it 16px from the badges (HOS-2987)', () => {
        expect(HEADER).toMatch(
            /\.listing-header__title\s*\{[^}]*font-size: clamp\(1\.5rem, 4vw, 3rem\);/
        );
        // 8px flex gap + 8px margin on the badge row = 16px.
        expect(HEADER).toMatch(/\.listing-header__main\s*\{[^}]*gap: var\(--space-2, 8px\);/);
        expect(HEADER).toMatch(
            /\.listing-header__main > :global\(\.listing-header__badges\)\s*\{[^}]*margin-block-end: var\(--space-2, 8px\);/
        );
    });

    it('gives the title a row of its own: no grid column shares it (HOS-2761)', () => {
        // Expanded: a plain column. The grid below belongs to the compact band only.
        const expanded = HEADER.split('/* ---- Compact band')[0] ?? '';
        expect(expanded).not.toContain('grid-template-areas');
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

    it('compacts to TWO lines on every width: title, then badge + place + rating (HOS-2987)', () => {
        expect(HEADER).toMatch(
            /:global\(\.wave-header\.wave-header--compact\) \.listing-header__main\s*\{[^}]*display: grid;[^}]*'title title title'\s*'badges place rating';/
        );
        // The info line leaves the box tree so its children join the grid.
        expect(HEADER).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__info\s*\{\s*display: contents;/
        );
        expect(HEADER).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__meta\s*\{\s*display: none;/
        );
    });

    it('keeps 8px between the trimmed breadcrumb row and the badges, none in compact (HOS-2987)', () => {
        expect(HEADER).toMatch(/\.listing-header\s*\{[^}]*padding-top: var\(--space-2, 8px\);/);
        expect(HEADER).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header\s*\{\s*padding-top: 0;/
        );
    });

    it('sizes the compact title 24-26px on one ellipsised line (HOS-2987)', () => {
        expect(HEADER).toMatch(
            /:global\(\.wave-header\.wave-header--compact\) \.listing-header__main \.listing-header__title\s*\{[^}]*font-size: clamp\(1\.5rem, 2\.2vw, 1\.625rem\);[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/
        );
    });

    it('adds the actions as a centred third column from 768px, none below (HOS-2987)', () => {
        const desktop =
            HEADER.match(
                /@media \(min-width: 768px\) \{\s*:global\(\.wave-header\.wave-header--compact\)[\s\S]*?\n {4}\}/
            )?.[0] ?? '';
        expect(desktop).toMatch(/'title title title actions'\s*'badges place rating actions'/);
        expect(desktop).toMatch(
            /\.listing-header__info > :global\(\.listing-header__actions\)\s*\{[^}]*grid-area: actions;[^}]*align-self: center;[^}]*justify-self: end;/
        );
        expect(mobileStyles(ACTIONS)).toMatch(/\.listing-header__actions\s*\{\s*display: none;/);
    });

    it('shows a short rating (star, average, count) only in the compact band (HOS-2987)', () => {
        expect(markup(HEADER)).toMatch(
            /class="listing-header__compact-rating" aria-hidden="true">\s*<StarIcon/
        );
        expect(HEADER).toMatch(/\.listing-header__compact-rating\s*\{\s*display: none;/);
        expect(HEADER).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__compact-rating\s*\{[^}]*grid-area: rating;[^}]*display: inline-flex;/
        );
        // No reviews, no short rating.
        expect(markup(HEADER)).toMatch(
            /\{showsRating && rating && \(\s*<span class="listing-header__compact-rating"/
        );
    });

    it('keeps the band ~92px with a symmetric 1.2rem padding pair, so the block is centred on every width (HOS-2987)', () => {
        expect(HEADER).toMatch(
            /:global\(\.wave-header\.wave-header--compact \.wave-header__content:has\(\.listing-header\)\)\s*\{[^}]*padding-top: 1\.2rem;[^}]*padding-bottom: 1\.2rem;/
        );
    });
});

describe('breadcrumb row with the back button (HOS-2987)', () => {
    it('puts the back button and the trail on one line, button first', () => {
        expect(markup(CRUMB_ROW)).toMatch(
            /listing-breadcrumb-row__back wh-compact-hide">\s*<HeaderBackButton[\s\S]*?<Breadcrumbs locale=\{locale\} items=\{items\}/
        );
        expect(CRUMB_ROW).toMatch(
            /\.listing-breadcrumb-row\s*\{[^}]*display: flex;[^}]*align-items: center;/
        );
    });

    it('drops the button below 768px only with the gallery opt-in', () => {
        expect(CRUMB_ROW).toContain("'listing-breadcrumb-row--no-mobile-back': hideBackOnMobile");
        expect(CRUMB_ROW).toMatch(
            /@media \(max-width: 767px\) \{\s*\.listing-breadcrumb-row--no-mobile-back \.listing-breadcrumb-row__back\s*\{\s*display: none;/
        );
    });

    it.each(
        Object.entries(PAGES)
    )('%s mounts it in the breadcrumbs slot with the tight band', (_v, page) => {
        expect(page).toMatch(/<ListingBreadcrumbRow\s+slot="breadcrumbs"/);
        expect(page).toContain('backHref={headerProps.backHref}');
        expect(page).toContain('hideBackOnMobile={headerProps.hasMobileGalleryControls}');
        expect(page).toMatch(/showBreadcrumbs=\{true\}\s+tightBreadcrumbs/);
    });

    it('scopes the 12px / 4px breadcrumb padding to the opt-in, not to every WaveHeader', () => {
        expect(THEMES).toMatch(
            /\[data-wave-padding\]\[data-wave-breadcrumbs="tight"\]\s*\{\s*--wave-header-padding-top: var\(--space-3, 12px\);\s*--wave-header-breadcrumbs-padding-bottom: var\(--space-1, 4px\);/
        );
        expect(WAVE).toContain("breadcrumbs = 'default'");
        expect(WAVE).toContain('data-wave-breadcrumbs={breadcrumbs}');
        expect(WAVE).toMatch(
            /\.wave-header__breadcrumbs\s*\{[^}]*padding-bottom: var\(--wave-header-breadcrumbs-padding-bottom, 0\.75rem\);/
        );
        expect(DETAIL_LAYOUT).toContain("breadcrumbs={tightBreadcrumbs ? 'tight' : 'default'}");
        expect(DETAIL_LAYOUT).toContain('tightBreadcrumbs = false');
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
        expect(HEADER).toMatch(
            /<RatingStars rating=\{rating\.average\} locale=\{locale\} size="sm" showValue \/>/
        );
        expect(HEADER).toContain("tPlural('review.list.totalReviews', rating.count");
    });

    it('renders no rating element without reviews', () => {
        expect(HEADER).toContain('const showsRating = rating !== null && rating.count > 0;');
        expect(HEADER).toMatch(/\{showsRating && rating && \(/);
    });

    it('draws no hand-made stars and no text heart', () => {
        // The compact rating uses the shared StarIcon, never a glyph.
        expect(HEADER).not.toMatch(/[★☆]|&#9733;/);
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

    it('hides every open-now placement in the compact band: line 2 is type, place, rating (HOS-2987)', () => {
        expect(OPEN_NOW).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__open-now--row,\s*:global\(\.wave-header--compact\) \.listing-header__open-now--place\s*\{\s*display: none;/
        );
    });

    it('keeps only the type badge in the compact band, on every width (HOS-2987)', () => {
        expect(BADGES).toMatch(
            /:global\(\.wave-header--compact\) \.listing-header__badges \.featured-badge,\s*:global\(\.wave-header--compact\) \.listing-header__badges \.listing-header__status-pill\s*\{\s*display: none;/
        );
        // The row no longer collapses on phones: the type badge stays visible there.
        expect(BADGES).not.toContain('wh-compact-hide-mobile');
    });

    it('mounts the open-now island in a reserved, CLS-free slot (HOS-2257)', () => {
        expect(markup(OPEN_NOW)).toMatch(
            /data-open-now-slot=\{placement\}\s*>\s*<VenueOpenNowBadge client:idle locale=\{locale\} openingHours=\{openingHours\} variant="inline" \/>/
        );
        expect(OPEN_NOW).toMatch(
            /\.listing-header__open-now \{[^}]*min-height: var\(--badge-block-size\);/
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
