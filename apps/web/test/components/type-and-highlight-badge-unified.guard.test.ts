/**
 * @file type-and-highlight-badge-unified.guard.test.ts
 * @description HOS-2962 guard. Type badges (Departamento, Heladeria, Excursion...)
 * share ONE look (`.type-badge`) and highlight badges (Destacado, Nuevo,
 * Verificado) share ONE look (`.featured-badge`), on cards of the three
 * verticals, the listing detail header and the map popups.
 *
 * Fails when a card / header / popup source:
 *   - stops rendering the shared badge, or
 *   - declares its own type- or highlight-badge surface (background, colour,
 *     border, radius, text-transform) in a rule named like a badge.
 * Layout (position, size, flex) stays free for callers.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string =>
    readFileSync(resolve(__dirname, '../../src', relative), 'utf8');

/** Declarations that define a badge's LOOK. Callers must never set them. */
const LOOK_PROPERTIES =
    /^\s*(?:background(?:-color|-image)?|color|border(?:-color|-radius|-style)?|text-transform)\s*:/m;

/**
 * Rule selectors that name a type or highlight badge under any of the usual
 * spellings (type/featured/promoted/verified/new/status/flag/kind/tag + badge,
 * pill, chip, label), kebab or camel case.
 */
const BADGE_SELECTOR =
    /(?:type|featured|promoted|verified|new|status|flag|kind|tag)[-_]?(?:badge|pill|chip|label)|(?:Type|Featured|Promoted|Verified|New|Status|Flag|Kind|Tag)(?:Badge|Pill|Chip|Label)|overlay-badge|__flag|__featured\b/;

/**
 * Selectors that are deliberately NOT part of the two unified looks: the
 * diagonal «Nuevo» corner ribbon, promotion pills (their own component) and the
 * blog overlay flags (news, trending) and post-header flags, which are post
 * categories rather than listing types or highlights (ai-search ResultCard is
 * also out of scope for this ticket). Anything else that names a badge must stay look-free.
 */
const OUT_OF_SCOPE =
    /status-(?:corner|text)|promo-badge|promoBadge|card-promotion|overlay-badge|post-header__flag/;

/** True when `source` carries `cls` as a whole class token (not as part of `x__cls`). */
const hasClass = (source: string, cls: string): boolean =>
    new RegExp(`(?:^|[\\s"'\`{])${cls}(?![\\w-])`, 'm').test(source);

/** Every `selector { body }` pair of a stylesheet whose selector names a badge. */
const badgeRules = (css: string): ReadonlyArray<{ selector: string; body: string }> => {
    const rules: Array<{ selector: string; body: string }> = [];
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = (match[1] ?? '').trim();
        if (BADGE_SELECTOR.test(selector) && !OUT_OF_SCOPE.test(selector))
            rules.push({ selector, body: match[2] ?? '' });
    }
    return rules;
};

const styleOf = (source: string): string =>
    [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');

interface Surface {
    readonly name: string;
    /** Markup/script file. */
    readonly file: string;
    /** Extra stylesheet(s) that style this surface. */
    readonly css?: readonly string[];
    readonly type?: RegExp;
    /** The source renders a highlight badge, so it must carry the global `featured-badge` class. */
    readonly highlight?: boolean;
    /** Extra per-kind patterns (each badge kind is checked on its own). */
    readonly kinds?: Readonly<Record<string, RegExp>>;
}

const SURFACES: readonly Surface[] = [
    {
        name: 'AccommodationCard',
        file: 'components/shared/cards/AccommodationCard.astro',
        css: ['components/shared/cards/AccommodationCard.css'],
        type: /<AccommodationTypeBadge/,
        highlight: true
    },
    {
        name: 'VenueCard',
        file: 'components/venue/VenueCard.astro',
        css: ['components/venue/VenueCard.css'],
        type: /<TypeBadge label=\{typeLabel\}/,
        highlight: true
    },
    {
        name: 'ExperienceCard',
        file: 'components/experience/ExperienceCard.astro',
        type: /<TypeBadge label=\{typeLabel\}/,
        highlight: true
    },
    {
        name: 'ListingHeaderBadges',
        file: 'components/listing/header/ListingHeaderBadges.astro',
        type: /<TypeBadge[^>]*listing-header-badge/,
        highlight: true,
        kinds: {
            // Each header badge kind is its own branch: one losing the class must fail alone.
            featured: /<span class="featured-badge listing-header-badge">\s*<StarIcon/,
            verified:
                /<span class="featured-badge featured-badge--info listing-header-badge">\s*<CheckCircleIcon/,
            new: /<span class="featured-badge listing-header-badge">\{badge\.label\}<\/span>/
        }
    },
    {
        name: 'AccommodationCardPopup (map)',
        file: 'components/maps/AccommodationCardPopup.client.tsx',
        css: ['components/maps/ListingMap.module.css'],
        type: /className=\{`type-badge /,
        highlight: true
    },
    {
        name: 'MapSidebarCard (map carousel)',
        file: 'components/maps/MapSidebarCard.tsx',
        css: ['components/maps/MapSidebarCard.module.css'],
        type: /className="type-badge"/,
        highlight: true
    },
    // Highlight-only surfaces: their type (if any) is not a listing type badge.
    {
        name: 'DestinationCard',
        file: 'components/shared/cards/DestinationCard.astro',
        highlight: true
    },
    {
        name: 'EventCardHorizontal',
        file: 'components/shared/cards/EventCardHorizontal.astro',
        css: ['components/shared/cards/EventCardHorizontal.css'],
        highlight: true
    },
    {
        name: 'ArticleCard',
        file: 'components/shared/cards/ArticleCard.astro',
        highlight: true
    },
    {
        name: 'FeaturedArticleCard',
        file: 'components/shared/cards/FeaturedArticleCard.astro',
        highlight: true
    },
    {
        name: 'PostDetailHeader',
        file: 'components/post/PostDetailHeader.astro',
        highlight: true
    }
];

describe.each(SURFACES)('$name', (surface) => {
    const source = read(surface.file);
    const styles = [styleOf(source), ...(surface.css ?? []).map(read)].join('\n');

    if (surface.type) {
        it('renders its type badge through the shared type badge', () => {
            expect(source).toMatch(surface.type as RegExp);
        });
    }

    if (surface.highlight) {
        it('renders its highlight badge through the shared featured-badge', () => {
            expect(hasClass(source, 'featured-badge')).toBe(true);
        });
    }

    for (const [kind, pattern] of Object.entries(surface.kinds ?? {})) {
        it(`keeps the shared highlight class on its ${kind} badge`, () => {
            expect(source).toMatch(pattern);
        });
    }

    it('declares no badge surface of its own (background, colour, border, radius, casing)', () => {
        const offenders = badgeRules(styles).filter(({ body }) => LOOK_PROPERTIES.test(body));
        expect(offenders.map(({ selector }) => selector)).toEqual([]);
    });

    it('no longer carries a bespoke type chip or pill class', () => {
        expect(source + styles).not.toMatch(
            /(?:venue-card|exp-card)__type-badge|popupTypeChip|cardTypePill|listing-header__status-pill/
        );
    });
});

describe('the two shared looks (components.css)', () => {
    const css = read('styles/components.css');
    const rule = (selector: string): string =>
        css.match(new RegExp(`${selector.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';

    it('type badge is tinted, in tokens, with no uppercase', () => {
        const body = rule('.type-badge');
        expect(body).toContain('background-color: var(--brand-primary-a12)');
        expect(body).toContain('var(--brand-primary-link)');
        expect(body).toContain('text-transform: none');
        expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|oklch\(/i);
    });

    it('highlight badge is the accent fill, in tokens, with no uppercase', () => {
        const body = rule('.featured-badge');
        expect(body).toContain('var(--brand-accent-text)');
        expect(body).not.toContain('uppercase');
        expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|oklch\(/i);
    });
});
