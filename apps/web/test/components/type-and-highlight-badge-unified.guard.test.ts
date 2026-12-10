/**
 * @file type-and-highlight-badge-unified.guard.test.ts
 * @description HOS-2962 guard. Every type badge (Departamento, Heladeria,
 * Excursion...), featured badge (Destacado) and info badge (Verificado) shares
 * ONE geometry: height, radius, font size and weight, line height, padding,
 * icon size and gap. The only source is the shared block in
 * `styles/components.css` (`.type-badge, .featured-badge` + the `--badge-*`
 * tokens). Colours are NOT asserted here (see type-badge-contrast.test.ts).
 * «Nuevo» in the listing header is the single exception.
 *
 * Fails when a card / header / popup source:
 *   - stops rendering the shared badge classes, or
 *   - declares its own geometry or casing in a rule named like a badge.
 * Position, flex and colours stay free for callers.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string =>
    readFileSync(resolve(__dirname, '../../src', relative), 'utf8');

/** Declarations that define a badge's GEOMETRY and casing. Callers must never set them. */
const GEOMETRY_PROPERTIES =
    /^\s*(?:height|block-size|min-height|min-block-size|max-height|max-block-size|padding(?:-[a-z]+)*|border-radius|font-size|font-weight|line-height|gap|column-gap|text-transform|letter-spacing)\s*:/m;

/**
 * Rule selectors that name a type or highlight badge under any of the usual
 * spellings (type/featured/promoted/verified/new/status/flag/kind/tag + badge,
 * pill, chip, label), kebab or camel case.
 */
const BADGE_SELECTOR =
    /(?:type|featured|promoted|verified|new|status|flag|kind|tag)[-_]?(?:badge|pill|chip|label)|(?:Type|Featured|Promoted|Verified|New|Status|Flag|Kind|Tag)(?:Badge|Pill|Chip|Label)|overlay-badge|__flag|__featured\b|\.listing-header-badge(?!--)|wh-compact-badge/;

/**
 * Selectors that are deliberately NOT part of the two unified looks: the
 * diagonal «Nuevo» corner ribbon, promotion pills (their own component) and the
 * blog overlay flags (news, trending) and post-header flags, which are post
 * categories rather than listing types or highlights (ai-search ResultCard is
 * also out of scope for this ticket). Anything else that names a badge must stay look-free.
 */
const OUT_OF_SCOPE =
    /status-(?:corner|text)|promo-badge|promoBadge|card-promotion|overlay-badge|post-header__flag|a\.acc-type-badge|listing-header__status-pill/;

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
        name: 'AccommodationTypeBadge',
        file: 'components/shared/ui/AccommodationTypeBadge.astro',
        type: /'type-badge'/
    },
    {
        name: 'VenueCard',
        file: 'components/venue/VenueCard.astro',
        css: ['components/venue/VenueCard.css'],
        type: /<TypeBadge label=\{typeLabel\}>/,
        highlight: true
    },
    {
        name: 'ExperienceCard',
        file: 'components/experience/ExperienceCard.astro',
        type: /<TypeBadge label=\{typeLabel\}>/,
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
            new: /class="listing-header__status-pill listing-header-badge listing-header-badge--new"/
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

    it('declares no badge geometry or casing of its own (size, padding, radius, font, gap)', () => {
        const offenders = badgeRules(styles).filter(({ body }) => GEOMETRY_PROPERTIES.test(body));
        expect(offenders.map(({ selector }) => selector)).toEqual([]);
    });

    it('no longer carries a bespoke type chip or pill class', () => {
        expect(source + styles).not.toMatch(
            /(?:venue-card|exp-card)__type-badge|popupTypeChip|cardTypePill/
        );
    });
});

describe('the shared geometry (components.css)', () => {
    const css = read('styles/components.css');
    const group = css.match(/\n\.type-badge,\n\.featured-badge \{([^}]*)\}/)?.[1] ?? '';
    const tokens = css.match(/:root \{([^}]*--badge-block-size[^}]*)\}/)?.[1] ?? '';

    it('declares the --badge-* tokens once on :root', () => {
        for (const token of [
            '--badge-block-size',
            '--badge-font-size',
            '--badge-font-weight',
            '--badge-line-height',
            '--badge-padding-inline',
            '--badge-gap',
            '--badge-icon-size'
        ]) {
            expect(tokens).toContain(`${token}:`);
        }
    });

    it('type and featured badges are sized ONLY by those tokens, in one rule', () => {
        expect(group).toContain('block-size: var(--badge-block-size)');
        expect(group).toContain('padding: 0 var(--badge-padding-inline)');
        expect(group).toContain('font-size: var(--badge-font-size)');
        expect(group).toContain('font-weight: var(--badge-font-weight)');
        expect(group).toContain('line-height: var(--badge-line-height)');
        expect(group).toContain('gap: var(--badge-gap)');
        expect(group).toContain('border-radius: var(--radius-pill');
        expect(group).toContain('text-transform: none');
    });

    it('centres content: inline-flex + align-items:center + unit line-height, labels trimmed to caps', () => {
        expect(group).toContain('display: inline-flex');
        expect(group).toContain('align-items: center');
        expect(tokens).toContain('--badge-line-height: 1;');
        expect(css).toMatch(
            /@supports \(text-box: trim-both cap alphabetic\) \{\s*\.type-badge > span,\s*\.featured-badge > span \{\s*text-box: trim-both cap alphabetic;/
        );
    });

    it('sizes the icon of both badges from the same token', () => {
        expect(css).toMatch(
            /\.type-badge > svg,\s*\.featured-badge > svg \{[^}]*inline-size: var\(--badge-icon-size\)/
        );
    });

    it('colour rules of the two badges carry no geometry', () => {
        const colourRules = [
            ...css.matchAll(
                /\n(\.type-badge|\.featured-badge|\.featured-badge\.featured-badge--info) \{([^}]*)\}/g
            )
        ].filter((m) => !m[2]?.includes('var(--badge-block-size)'));
        expect(colourRules.length).toBeGreaterThanOrEqual(3);
        for (const m of colourRules) expect(m[2]).not.toMatch(GEOMETRY_PROPERTIES);
    });

    it('«Nuevo» in the header is sentence case (no uppercase), colours from production', () => {
        const src = read('components/listing/header/ListingHeaderBadges.astro');
        const rule = src.match(/\.listing-header__status-pill \{[^}]*\}/)?.[0] ?? '';
        expect(rule).toContain('text-transform: none');
        expect(rule).not.toContain('uppercase');
        expect(src).toContain("getBadgeStatusColor({ status: 'new' })");
    });

    it('«Nuevo» is the only badge outside it, and only in the listing header', () => {
        expect(css).toContain('.listing-header-badges .listing-header-badge--new {');
        expect(read('components/listing/header/ListingHeaderBadges.astro')).toContain(
            'listing-header-badge--new'
        );
    });
});
