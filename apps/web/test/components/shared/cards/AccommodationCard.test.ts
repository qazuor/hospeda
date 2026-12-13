/**
 * @file AccommodationCard.test.ts
 * @description Unit tests for AccommodationCard.astro component.
 * Follows Astro testing pattern: read source file and assert on content.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
    resolve(__dirname, '../../../../src/components/shared/cards/AccommodationCard.astro'),
    'utf8'
);
const styles = readFileSync(
    resolve(__dirname, '../../../../src/components/shared/cards/AccommodationCard.css'),
    'utf8'
);
const sidebarStyles = readFileSync(
    resolve(__dirname, '../../../../src/components/maps/MapSidebarCard.module.css'),
    'utf8'
);
const popupStyles = readFileSync(
    resolve(__dirname, '../../../../src/components/maps/ListingMap.module.css'),
    'utf8'
);

describe('AccommodationCard.astro', () => {
    describe('imports', () => {
        it('should import FavoriteButton island from shared/favorite', () => {
            expect(src).toContain("from '@/components/shared/favorite/FavoriteButton.client'");
            expect(src).toContain('FavoriteButton');
        });

        it('should import and render the CompareCardSelect island (HOS-85)', () => {
            expect(src).toContain("from '@/components/shared/compare/CompareCardSelect.client'");
            expect(src).toContain('<CompareCardSelect');
            expect(src).toContain('accommodationId={data.id}');
            expect(src).toContain('accommodationName={data.name}');
        });

        it('should NOT import the old CompareButton island (replaced by CompareCardSelect, HOS-85)', () => {
            expect(src).not.toContain('compare/CompareButton');
            expect(src).not.toContain('<CompareButton');
        });

        it('should NOT import FavoriteIcon directly (delegated to FavoriteButton island)', () => {
            // FavoriteIcon is now rendered internally by FavoriteButton — the card
            // should not import it to avoid shipping a duplicate icon bundle.
            expect(src).not.toContain('FavoriteIcon');
        });

        it('should import GalleryIcon, LocationIcon and StarIcon from @repo/icons', () => {
            expect(src).toContain("from '@repo/icons'");
            expect(src).toContain('GalleryIcon');
            expect(src).toContain('LocationIcon');
            expect(src).toContain('StarIcon');
        });

        it('should import resolveAmenityIcon from extracted icon module', () => {
            expect(src).toContain('resolveAmenityIcon');
            expect(src).toContain("from './accommodation-card-icons'");
        });

        it('should bake "new" and "featured" badge colors into scoped CSS (no inline style=, SPEC-046)', () => {
            // SPEC-046 GAP-046-09a: the badge colors are constants (status='new' /
            // status='featured' from getBadgeStatusColor) so we hard-code them in
            // the scoped <style> instead of threading via inline style= attributes.
            expect(styles).toContain('var(--hospeda-forest)');
            expect(styles).toContain('var(--brand-accent)');
            expect(src).not.toContain('getBadgeStatusColor');
        });

        it('should import the shared AccommodationTypeBadge', () => {
            expect(src).toContain("from '@/components/shared/ui/AccommodationTypeBadge.astro'");
        });

        it('should not import the per-type colour helpers (delegated to the badge)', () => {
            expect(src).not.toContain('getAccommodationTypeColor');
            expect(src).not.toContain('getAccommodationTypeLabel');
        });

        it('should import formatPrice from @/lib/format-utils', () => {
            expect(src).toContain("from '@/lib/format-utils'");
            expect(src).toContain('formatPrice');
        });

        it('should import buildUrl from @/lib/urls', () => {
            expect(src).toContain("from '@/lib/urls'");
            expect(src).toContain('buildUrl');
        });

        it('should import AccommodationCardData type', () => {
            expect(src).toContain('AccommodationCardData');
        });

        it('should import SupportedLocale type', () => {
            expect(src).toContain('SupportedLocale');
        });
    });

    describe('props interface', () => {
        it('should define Props interface', () => {
            expect(src).toContain('interface Props');
        });

        it('should declare data prop as readonly AccommodationCardData', () => {
            expect(src).toContain('readonly data: AccommodationCardData');
        });

        it('should declare locale prop as readonly SupportedLocale', () => {
            expect(src).toContain('readonly locale: SupportedLocale');
        });

        it('no longer declares isAuthenticated prop (removed HOS-369 WB0-5)', () => {
            expect(src).not.toContain('isAuthenticated');
        });
    });

    describe('FavoriteButton island integration (SPEC-098)', () => {
        it('opts into the shared quota tooltip without adding a second visible counter', () => {
            expect(src.match(/<FavoriteButton\b[^>]*\/>/)?.[0]).toContain('showUsage="tooltip"');
        });
        it('should render FavoriteButton with client:visible directive', () => {
            // Defer hydration until the card scrolls into view to keep the
            // initial JS payload small on listing pages with many cards.
            expect(src).toContain('client:visible');
            expect(src).not.toContain('client:load');
        });

        it('should pass entityId from data.id', () => {
            expect(src).toContain('entityId={data.id}');
        });

        it('should pass entityType="ACCOMMODATION"', () => {
            expect(src).toContain('entityType="ACCOMMODATION"');
        });

        it('no longer passes initialIsFavorited/initialBookmarkId — FavoriteButton resolves client-side (HOS-369 WB0-5)', () => {
            expect(src).not.toContain('initialIsFavorited');
            expect(src).not.toContain('initialBookmarkId');
        });

        it('should pass count from data.bookmarkCount', () => {
            expect(src).toContain('count={data.bookmarkCount}');
        });

        it('should use standalone variant', () => {
            expect(src).toContain('variant="standalone"');
        });

        it('should forward locale to FavoriteButton', () => {
            expect(src).toContain('locale={locale}');
        });

        it('does NOT forward isAuthenticated to FavoriteButton — resolves client-side (HOS-369 WB0-5)', () => {
            expect(src).not.toMatch(/<FavoriteButton[\s\S]*?isAuthenticated=/);
        });
    });

    describe('whole-card compare selection overlay (HOS-85 post-review fix)', () => {
        /**
         * The original contextual CompareButton (`client:visible`) never
         * hydrated: it rendered `null` while compare mode was off, and the
         * `display: contents` wrapper around an empty render collapsed to a
         * 0x0 area, so the `IntersectionObserver` behind `client:visible`
         * never had anything to observe. This fix mounts CompareCardSelect
         * with `client:idle` (hydrates regardless of size/visibility) as an
         * overlay covering the WHOLE card, instead of a small button in the
         * card body.
         */
        const actionsBlock = src.slice(
            src.indexOf('acc-card__actions'),
            src.indexOf('CONTENT AREA')
        );
        const linkBlock = src.slice(src.indexOf('acc-card__link"'), src.indexOf('IMAGE AREA'));

        it('should NOT render any CompareButton inside the actions column', () => {
            expect(actionsBlock).not.toContain('<CompareButton');
            expect(actionsBlock).not.toContain('compare/CompareButton');
        });

        it('should still render FavoriteButton inside the actions column', () => {
            expect(actionsBlock).toContain('<FavoriteButton');
        });

        it('should NOT render the old contextual-variant CompareButton anywhere', () => {
            expect(src).not.toContain('variant="contextual"');
        });

        it('should mount CompareCardSelect with client:idle as the first child of the card link', () => {
            expect(linkBlock).toContain('<CompareCardSelect');
            const selectStart = linkBlock.indexOf('<CompareCardSelect');
            const selectTag = linkBlock.slice(
                selectStart,
                linkBlock.indexOf('/>', selectStart) + 2
            );
            // Scope the directive assertions to the CompareCardSelect tag itself:
            // the card link also hosts other islands (e.g. FavoriteButton) that
            // legitimately use client:visible.
            expect(selectTag).toContain('client:idle');
            expect(selectTag).not.toContain('client:visible');
            expect(selectTag).toContain('accommodationId={data.id}');
            expect(selectTag).toContain('accommodationName={data.name}');
            expect(selectTag).toContain('accommodationThumbnailUrl={data.featuredImage.url}');
            expect(selectTag).toContain('locale={locale}');
        });

        it('should give the card link position:relative so the overlay can anchor to it', () => {
            expect(styles).toContain('.acc-card__link {');
            const linkRuleIndex = styles.indexOf('.acc-card__link {');
            const linkRule = styles.slice(linkRuleIndex, styles.indexOf('}', linkRuleIndex));
            expect(linkRule).toContain('position: relative;');
        });

        it('should force the CompareCardSelect island wrapper to display:contents so it takes no layout space when hidden', () => {
            expect(styles).toContain('.acc-card__link > :global(astro-island)');
            expect(styles).toContain('display: contents;');
        });

        it('has no visible CTA: the whole card is the link, named for screen readers', () => {
            // Owner decision (30/11/2026): the «Ver alojamiento» button only
            // repeated the whole-card link. The link stays — its ::after makes
            // the card clickable — with the CTA text as sr-only content. In
            // compare mode the overlay (z-index 5) now owns every click.
            const footer = readFileSync(
                'src/components/shared/cards/CardPriceFooter.astro',
                'utf8'
            );
            expect(footer).not.toContain('card-price-footer__cta');
            expect(footer).not.toContain('ArrowRightIcon');
            expect(footer).toMatch(
                /<a href=\{href\} class="card-price-footer__link">\s*<span class="sr-only">\{cta\}/
            );
            expect(footer).toMatch(/\.card-price-footer__link::after \{[^}]*inset: 0/);
        });
    });

    describe('amenity icon resolver (extracted to accommodation-card-icons.ts)', () => {
        const iconsSrc = readFileSync(
            resolve(
                __dirname,
                '../../../../src/components/shared/cards/accommodation-card-icons.ts'
            ),
            'utf8'
        );

        it('should import resolveAmenityIcon in the card', () => {
            expect(src).toContain('resolveAmenityIcon');
        });

        it('should map WifiHigh to WifiHighIcon', () => {
            expect(iconsSrc).toContain('WifiHigh: WifiHighIcon');
        });

        it('should map Waves to PoolIcon', () => {
            expect(iconsSrc).toContain('Waves: PoolIcon');
        });

        it('should map Car to CarIcon', () => {
            expect(iconsSrc).toContain('Car: CarIcon');
        });

        it('should map FireSimple to BbqGrillIcon', () => {
            expect(iconsSrc).toContain('FireSimple: BbqGrillIcon');
        });

        it('should have a fallback icon (WifiIcon)', () => {
            expect(iconsSrc).toContain('?? WifiIcon');
        });

        it('should use a MAX_AMENITIES constant limiting to 4', () => {
            expect(src).toContain('MAX_AMENITIES = 4');
        });

        it('should render dynamic amenity icons from data.amenities', () => {
            expect(src).toContain('visibleAmenities');
            expect(src).toContain('visibleAmenities.map');
        });

        it('should show +N label when more amenities exist', () => {
            expect(src).toContain('extraAmenities');
            expect(src).toContain('+{extraAmenities}');
        });
    });

    describe('semantic structure', () => {
        it('should render an <article> element', () => {
            expect(src).toContain('<article');
        });

        it('should render an <img> element', () => {
            expect(src).toContain('<img');
        });

        it('should render an <h3> for the accommodation name', () => {
            expect(src).toContain('<h3');
        });
    });

    describe('image', () => {
        it('should use conditional loading expression (eager prop controls lazy vs eager)', () => {
            // SPEC-157 REQ-9: loading is no longer hardcoded to "lazy" — it uses
            // the eager prop so callers can opt-in to eager/high-priority loading.
            expect(src).toContain("loading={eager ? 'eager' : 'lazy'}");
        });

        it('should prefer caption over name as alt text (caption wins when present)', () => {
            // Caption from API media.featuredImage.caption is used first; name is the fallback.
            expect(src).toContain('data.featuredImage.caption ?? data.name');
        });

        it('should use data.featuredImage.url as the image src', () => {
            expect(src).toContain('data.featuredImage.url');
        });

        it('should have width and height on the card image', () => {
            expect(src).toContain('width="432"');
            expect(src).toContain('height="220"');
        });
    });

    describe('featured badge', () => {
        it('should conditionally render a status corner when isFeatured is true', () => {
            expect(src).toContain("photoBadge === 'featured'");
            expect(src).toContain('acc-card__status-corner');
        });
    });

    describe('verified badge (SPEC-291)', () => {
        it('should conditionally render the verified badge when data.isVerified is true', () => {
            expect(src).toContain('data.isVerified');
            expect(src).toMatch(/slot="meta"[\s\S]*data\.isVerified/);
        });

        it('should import and render CheckCircleIcon from @repo/icons', () => {
            expect(src).toContain('CheckCircleIcon');
        });
    });

    describe('content', () => {
        it('should use font-heading for the accommodation name', () => {
            expect(styles).toContain('font-heading');
        });

        it('should render LocationIcon for location', () => {
            expect(src).toContain('LocationIcon');
        });

        it('should prefer cityName from cityDestination over legacy location.city (SPEC-095)', () => {
            expect(src).toContain('data.cityName ?? data.location.city');
        });

        it('keeps the price slot and CTA in both priced and no-price variants', () => {
            expect(src).toContain(
                "price={formattedPrice} cta={t('account.recommendations.viewDetails')}"
            );
            expect(src).not.toContain('consultAvailability');
        });

        it('anchors the divider + price/CTA footer to the bottom of the card (HOS-2035)', () => {
            // Arrange — the content column grows to fill the card (flex: 1), so the
            // footer only lines up across a row when it is pushed to the bottom.
            // Without this, a card whose title wraps to one line puts its footer
            // ~28px higher than its neighbours (measured on the home "Destacados").
            const contentRule = styles.match(/\.acc-card__content\s*\{[^}]*\}/)?.[0] ?? '';
            const footer = readFileSync(
                'src/components/shared/cards/CardPriceFooter.astro',
                'utf8'
            );

            // Assert
            expect(contentRule).toMatch(/flex:\s*1/);
            expect(contentRule).toMatch(/flex-direction:\s*column/);
            expect(footer).toMatch(/margin-block-start:\s*auto/);
        });

        it('gives the consult label its own full-width line instead of wrapping it beside the CTA', () => {
            const footer = readFileSync(
                'src/components/shared/cards/CardPriceFooter.astro',
                'utf8'
            );
            expect(footer).toContain("{price || t('experience.priceOnRequest')}</strong>");
            expect(footer).toContain("'card-price-footer__amount--on-request': !price");
            expect(footer).toMatch(/\.card-price-footer__price \{[^}]*white-space: nowrap/);
        });

        it('styles the map sidebar consult label like the accommodation card', () => {
            expect(sidebarStyles).toMatch(
                /\.cardPriceValueConsult\s*\{[^}]*font-family:\s*var\(--font-sans\)[^}]*line-height:\s*17\.6px/
            );
            expect(sidebarStyles).toMatch(/\.cardPriceValueConsult\s*\{[^}]*white-space:\s*normal/);
        });

        it('lets the fixed-width map popup consult label shrink beside its CTA', () => {
            expect(popupStyles).toMatch(
                /\.popupPriceConsult\s*\{[^}]*min-width:\s*0[^}]*white-space:\s*normal/
            );
        });

        it('should render star rating icons', () => {
            expect(src).toContain('StarIcon');
            expect(src).toContain('fullStars');
        });

        it('should display reviewsCount', () => {
            expect(src).toContain('data.reviewsCount');
        });
    });

    describe('URL building', () => {
        it('should build detail URL with /alojamientos/ path and slug', () => {
            expect(src).toContain('/alojamientos/');
            expect(src).toContain('data.slug');
        });

        it('should link the card to the detail page', () => {
            expect(src).toContain('href={detailUrl}');
        });
    });

    describe('accessibility', () => {
        it('should mark decorative icons as aria-hidden', () => {
            expect(src).toContain('aria-hidden="true"');
        });

        it('should have focus-visible style on card link', () => {
            expect(
                readFileSync('src/components/shared/cards/CardPriceFooter.astro', 'utf8')
            ).toContain('card-price-footer__link:focus-visible');
        });

        it('should retain focus-visible CSS for the old fav-btn class (layout stability)', () => {
            // The .acc-card__fav-btn:focus-visible rule is kept in CSS for graceful
            // degradation even though the static button is replaced by FavoriteButton.
            expect(styles).toContain('acc-card__fav-btn:focus-visible');
        });
    });

    it('moves the visible and announced photo count off the photo and into the footer', () => {
        const footer = src.slice(
            src.indexOf('<CardPriceFooter'),
            src.indexOf('</CardPriceFooter>')
        );
        expect(footer).toContain("<span>{tPlural('common.photos'");
    });

    it('labels every metadata chip with visible text instead of a bare icon', () => {
        const meta = src.slice(src.indexOf('slot="meta"'), src.indexOf('</CardPriceFooter>'));
        expect(meta).toContain("<span>{t('home.accommodations.badge.verified')}</span>");
        expect(meta).toContain("<span>{t('home.accommodations.badge.aiChat')}</span>");
        expect(meta.match(/class="acc-card__chip/g)).toHaveLength(3);
        // The hint adds information instead of repeating the label.
        expect(meta).toContain('badge.verifiedHint');
        expect(meta).toContain('badge.aiChatHint');
        expect(meta).toContain('badge.photosHint');
    });

    it('renders the promotion pills on the photo, not between the category row and the name', () => {
        const imageArea = src.slice(src.indexOf('IMAGE AREA'), src.indexOf('CONTENT AREA'));
        const content = src.slice(src.indexOf('CONTENT AREA'));
        expect(imageArea).toContain('accommodation-promo-badges');
        expect(content).not.toContain('CardPromotionPills');
        const rule = styles.slice(styles.indexOf('.acc-card__promo-badges {'));
        expect(rule.slice(0, rule.indexOf('}'))).toContain('position: absolute;');
    });

    it('keeps the featured badge and the promotion pills in one non-wrapping row', () => {
        const row = src.slice(
            src.indexOf('data-testid="accommodation-promo-badges"'),
            src.indexOf('Wave separator')
        );
        expect(row).toContain('acc-card__featured-badge');
        expect(row).toContain('<CardPromotionPills');
        const rule = styles.slice(styles.indexOf('.acc-card__promo-badges {'));
        expect(rule.slice(0, rule.indexOf('}'))).toContain('flex-wrap: nowrap;');
        // The featured badge is no longer positioned on its own.
        expect(styles).not.toMatch(/\.acc-card__featured-badge \{[^}]*position: absolute/);
    });

    it('shows only the VIP pill when a listing carries both promotions', () => {
        const pills = readFileSync('src/components/shared/cards/CardPromotionPills.astro', 'utf8');
        expect(pills).toContain('const showFree = badges.free && !plan;');
        expect(pills).toContain('{showFree && (');
        expect(pills).not.toContain('{badges.free && (');
    });
});

// Merged from test/components/AccommodationCard.test.ts (HOS-2864). SPEC-157 REQ-9:
// above-the-fold cards opt in to `eager`, which switches `loading` to "eager" and adds
// `fetchpriority="high"` so the browser prioritises LCP candidate images.
describe('AccommodationCard.astro (SPEC-157 eager prop)', () => {
    describe('SPEC-157 REQ-9 — eager prop for LCP optimisation', () => {
        it('declares an optional readonly eager prop in the Props interface', () => {
            expect(src).toContain('readonly eager?: boolean');
        });

        it('destructures eager from Astro.props with a false default', () => {
            expect(src).toMatch(/eager\s*=\s*false/);
        });

        it('uses the conditional loading expression on the <Image> branch', () => {
            expect(src).toContain("loading={eager ? 'eager' : 'lazy'}");
        });

        it('sets fetchpriority conditionally on the <Image> branch', () => {
            expect(src).toContain("fetchpriority={eager ? 'high' : undefined}");
        });

        it('uses the conditional loading expression on the plain <img> fallback branch', () => {
            // Both image branches must respect the eager flag — assert the
            // conditional appears at least twice (once per branch).
            const matches = src.match(/loading=\{eager \? 'eager' : 'lazy'\}/g);
            expect(matches).not.toBeNull();
            expect(matches!.length).toBeGreaterThanOrEqual(2);
        });

        it('sets fetchpriority conditionally on the plain <img> fallback branch too', () => {
            const matches = src.match(/fetchpriority=\{eager \? 'high' : undefined\}/g);
            expect(matches).not.toBeNull();
            expect(matches!.length).toBeGreaterThanOrEqual(2);
        });
    });

    describe('default behaviour (eager=false)', () => {
        it('does not hardcode loading="lazy" without the conditional', () => {
            // There must be no bare loading="lazy" attribute left — all loading
            // attributes should use the conditional expression.
            expect(src).not.toContain('loading="lazy"');
        });
    });
});
