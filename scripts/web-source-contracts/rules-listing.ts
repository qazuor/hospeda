/**
 * @file rules-listing.ts
 * @description The rules of `check:web-listing-composition` (HOS-2808 T-7.3): how the three
 * listing detail pages (accommodation, venue, experience) are composed. Each keeps its
 * original header.
 */

import { posix } from 'node:path';
import type { SourceTree } from '../package-scanners/core.js';
import type { WebContractRule } from './runner.js';
import { stripHtmlComments } from './strip-comments.js';

const WEB_SRC = 'apps/web/src';

/** The three listing detail pages, relative to `src`. */
export const LISTING_DETAIL_PAGES = [
    { vertical: 'accommodation', page: 'pages/[lang]/alojamientos/[slug].astro' },
    { vertical: 'venue', page: 'pages/[lang]/comer-y-salir/[slug].astro' },
    { vertical: 'experience', page: 'pages/[lang]/experiencias/[slug].astro' }
] as const;

// ---------------------------------------------------------------------------------------
// listing-action-bar-presence
// ---------------------------------------------------------------------------------------

/** The template part of an `.astro` file, with HTML and JSX comments removed. */
export function templateOf(source: string): string {
    const fence = source.indexOf('---', source.indexOf('---') + 3);
    return stripHtmlComments(source.slice(fence + 3)).replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
}

/**
 * HOS-2579 owner criterion (24/11/2026) and §6.10.1, from
 * `apps/web/test/pages/listing-action-bar-presence.guard.test.ts`: every listing detail page
 * of the three verticals mounts the action bar unconditionally, so the mobile dock always has
 * a `[data-mobile-dock-slot="contact"] [data-dock-item]` and stays pinned while scrolling.
 *
 * What it cannot see: it reads source, so it proves the mount is not wrapped in a JSX
 * condition and that the bar gets the facts it needs, not that the island hydrates
 * (`ListingContactBar.test.tsx` and `apps/e2e/tests/guest/guest-13-listing-detail-action-bar.spec.ts`).
 */
const actionBarRule: WebContractRule = {
    id: 'listing-action-bar-presence',
    origin: 'apps/web/test/pages/listing-action-bar-presence.guard.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        for (const { vertical, page } of LISTING_DETAIL_PAGES) {
            const template = templateOf(tree.read(`${WEB_SRC}/${page}`));
            const mounts = [...template.matchAll(/<ListingContactBar\b/g)];
            if (mounts.length !== 1) {
                out.push(`${page}: mounts ListingContactBar ${mounts.length} time(s), expected 1`);
                continue;
            }
            const before = template.slice(0, mounts[0]?.index).trimEnd();
            // A conditional mount ends its guard with `&& (`, `? (` or `<>` right before the tag.
            if (/(&&|\?|\|\||<>)\s*\(?$/.test(before) || before.endsWith('(')) {
                out.push(`${page}: ListingContactBar is mounted inside a condition`);
            }
            const mount = template.slice(template.indexOf('<ListingContactBar'));
            const props = mount.slice(0, mount.indexOf('/>'));
            if (!props.includes(`vertical="${vertical}"`))
                out.push(`${page}: missing vertical="${vertical}"`);
            for (const [name, pattern] of [
                ['listingName', /listingName=\{/],
                ['shareUrl', /shareUrl=\{`\$\{siteOrigin\}\$\{Astro\.url\.pathname\}`\}/],
                ['phoneHref', /phoneHref=\{barPhoneHref\}/],
                ['primary', /primary=\{/]
            ] as const) {
                if (!pattern.test(props)) out.push(`${page}: the bar misses its ${name} prop`);
            }
            // §6.10.3: nothing per-viewer crosses into the island.
            if (/Astro\.locals|session|user\b|isFavorited|entitle/i.test(props)) {
                out.push(`${page}: a per-viewer value crosses into the bar`);
            }
            // HOS-3128: every vertical has a comparator, so every bar carries Comparar.
            if (!/compare=\{/.test(props)) {
                out.push(`${page}: the bar misses its Comparar control`);
            }
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// listing-whatsapp-brand-mark
// ---------------------------------------------------------------------------------------

/**
 * HOS-2629, from `apps/web/test/static-guards/listing-whatsapp-brand-mark.test.ts`: every
 * WhatsApp control on a listing page renders the official brand mark (`WhatsappIcon`,
 * simpleicons) the mobile action bar uses, never the generic Phosphor `WhatsappLogo`.
 */
const LISTING_WHATSAPP_SURFACES = [
    'components/listing/contact/ListingActionBarButtons.tsx',
    'components/listing/contact/ListingContactActions.tsx',
    'components/accommodation/WhatsAppContact.client.tsx'
] as const;

const whatsappBrandRule: WebContractRule = {
    id: 'listing-whatsapp-brand-mark',
    origin: 'apps/web/test/static-guards/listing-whatsapp-brand-mark.test.ts',
    check: ({ tree }) =>
        LISTING_WHATSAPP_SURFACES.flatMap((file) => {
            const source = tree.read(`${WEB_SRC}/${file}`);
            return [
                ...(/\bWhatsappLogo\b/.test(source)
                    ? [`${file}: uses the Phosphor WhatsappLogo`]
                    : []),
                ...(/<WhatsappIcon\b/.test(source) ? [] : [`${file}: must render <WhatsappIcon`])
            ];
        })
};

// ---------------------------------------------------------------------------------------
// accommodation-listing-catalog-via-helper
// ---------------------------------------------------------------------------------------

/**
 * HOS-2057, from `apps/web/test/pages/accommodation-listing-catalog-via-helper.guard.test.ts`:
 * every page under `src/pages/[lang]/alojamientos/**` reads the amenity/feature catalog
 * through `lib/filters/accommodation-filter-catalog`, never by calling `amenitiesApi.list` /
 * `featuresApi.list` directly (a raw call brings back the 100-row truncation, the missing
 * vertical scope and the dropped `name` sort). It matches source text, so a catalog read
 * hidden behind another helper is invisible. The regex tolerates whitespace and optional
 * chaining between the tokens.
 */
export const RAW_CATALOG_CALL = /\b(?:amenitiesApi|featuresApi)\s*(?:\?\.|\.|\[\s*['"`])\s*list\b/;

const catalogViaHelperRule: WebContractRule = {
    id: 'accommodation-listing-catalog-via-helper',
    origin: 'apps/web/test/pages/accommodation-listing-catalog-via-helper.guard.test.ts',
    check: ({ tree }) => {
        const dir = `${WEB_SRC}/pages/[lang]/alojamientos`;
        const files = tree.walk({ dir }).filter((file) => /\.(astro|tsx?)$/.test(file));
        const out = files.length > 0 ? [] : [`${dir}: no page scanned`];
        for (const file of files) {
            if (RAW_CATALOG_CALL.test(tree.read(file))) out.push(`${file}: raw catalog call`);
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// listing-detail-shared-components
// ---------------------------------------------------------------------------------------

/**
 * HOS-2579 AC-8, §6.3 to §6.5, from
 * `apps/web/test/static-guards/listing-detail-shared-components.guard.test.ts`: the three
 * listing detail pages render their header, contact block and location block through ONE
 * shared component each, and the per-vertical components those replaced stay deleted and
 * unimported.
 *
 * What it does NOT see: a re-created copy under a new name; render order (PR 3's tests);
 * owner editors and managers; a dynamic `import()` or a specifier built from a variable
 * (only static `import ... from '...'` lines are read).
 */
export const REPLACED_LISTING_COMPONENTS = [
    'components/accommodation/DetailHeader.astro',
    'components/venue/VenueDetailHeader.astro',
    'components/experience/ExperienceHero.astro',
    'components/accommodation/AccommodationContactBlock.astro',
    'components/venue/VenueContactBlock.astro',
    'components/experience/ExperienceContactBlock.astro',
    'components/listing/contact/ListingContactChannels.astro',
    'components/venue/VenueAddress.astro',
    'components/experience/ExperienceMeetingPoint.astro',
    'components/accommodation/LocationSection.astro',
    // HOS-2579 PR 3: split into its slots (ExperienceDescription + the page).
    'components/experience/ExperienceInfo.astro'
] as const;

const SHARED_IMPORTS = [
    "import ListingHeader from '@/components/listing/header/ListingHeader.astro'",
    "import LocationSection from '@/components/listing/location/LocationSection.astro'"
] as const;
const CONTACT_IMPORT =
    "import ListingContactBlock from '@/components/listing/contact/ListingContactBlock.astro'";
/** Venues and experiences compose the block with the WhatsApp island in a wrapper. */
const CONTACT_WRAPPERS: Readonly<Record<string, readonly [string, string]>> = {
    Venue: ['VenueContactSection', 'venue'],
    Experience: ['ExperienceContactSection', 'experience']
};

/** Resolves a static import specifier to a path relative to `src`, or `null`. */
function srcRelative(from: string, specifier: string): string | null {
    if (specifier.startsWith('@/')) return specifier.slice(2);
    if (specifier.startsWith('.')) {
        return posix.relative(WEB_SRC, posix.normalize(posix.join(posix.dirname(from), specifier)));
    }
    return null;
}

/** Whether a source statically imports one of the replaced components. */
export function importsReplaced(file: string, source: string): boolean {
    const deleted = new Set(
        REPLACED_LISTING_COMPONENTS.map((path) => path.replace(/\.astro$/, ''))
    );
    return [...source.matchAll(/^\s*import\s[^'"]*?from\s+['"]([^'"]+)['"]/gm)]
        .map(([, specifier]) => srcRelative(file, specifier as string))
        .some((target) => target !== null && deleted.has(target.replace(/\.astro$/, '')));
}

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

const sharedComponentsRule: WebContractRule = {
    id: 'listing-detail-shared-components',
    origin: 'apps/web/test/static-guards/listing-detail-shared-components.guard.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        for (const { vertical: lower, page } of LISTING_DETAIL_PAGES) {
            const vertical = capitalize(lower);
            const src = tree.read(`${WEB_SRC}/${page}`);
            for (const statement of SHARED_IMPORTS) {
                if (!src.includes(statement)) out.push(`${page}: missing ${statement}`);
            }
            const wrapper = CONTACT_WRAPPERS[vertical];
            if (wrapper) {
                const [name, dir] = wrapper;
                if (!src.includes(`import ${name} from '@/components/${dir}/${name}.astro'`)) {
                    out.push(`${page}: must import ${name}`);
                }
                const section = tree.read(`${WEB_SRC}/components/${dir}/${name}.astro`);
                if (!section.includes(CONTACT_IMPORT))
                    out.push(`${name}.astro: missing ${CONTACT_IMPORT}`);
                if (!section.includes('<ListingContactBlock'))
                    out.push(`${name}.astro: must render <ListingContactBlock`);
            } else if (!src.includes(CONTACT_IMPORT)) {
                out.push(`${page}: missing ${CONTACT_IMPORT}`);
            }
            for (const call of [
                `build${vertical}Header({`,
                `build${vertical}ContactBlock({`,
                `build${vertical}Location({`,
                // Self-closing or with an `actions` slot: the props are what must be shared.
                '<ListingHeader {...headerProps}'
            ]) {
                if (!src.includes(call)) out.push(`${page}: missing ${call}`);
            }
        }
        for (const file of REPLACED_LISTING_COMPONENTS) {
            if (tree.exists(`${WEB_SRC}/${file}`)) out.push(`${file}: must stay deleted`);
        }
        const files = tree.walk({ dir: WEB_SRC }).filter((file) => /\.(astro|tsx?)$/.test(file));
        if (files.length === 0) out.push(`${WEB_SRC}: no source file scanned`);
        for (const file of files) {
            if (importsReplaced(file, tree.read(file)))
                out.push(`${file}: imports a replaced component`);
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// listing-detail-no-glyph-icons
// ---------------------------------------------------------------------------------------

/**
 * HOS-2579 §6.7, AC-20, from `apps/web/test/static-guards/listing-detail-no-glyph-icons.guard.test.ts`:
 * the three listing detail pages draw their icons with `@repo/icons`, never with an emoji or a
 * text glyph.
 *
 * The set it scans: the three pages; every file under `components/listing/**`; every
 * component the pages import from `components/{accommodation,venue,experience}/**`, followed
 * TRANSITIVELY through imports inside those folders or `components/listing/**`. Out of the
 * set: owner editors and managers (`*Manager.client.tsx`, `components/listing/editor/**`).
 *
 * What fails: emoji ranges U+1F300–U+1FAFF and U+2600–U+27BF; `★ ☆ ♥ ♡ → ← ↗ ↘ ↑ ↓ ✕ ✓`; the
 * entities `&#9733;` / `&#9829;`; a CSS `content:` holding one as a `\XXXX` escape.
 *
 * What it does NOT see: comments (block, HTML, full-line `//`; a trailing `// ★` after code
 * fails); i18n strings; imports it cannot resolve (only `@/components/...` and relative
 * specifiers, not barrels outside the folders or `components/shared`, `components/maps`);
 * runtime data.
 */
const COMPONENTS = `${WEB_SRC}/components`;
const FOLLOWED_DIRS = ['accommodation', 'venue', 'experience', 'listing'].map(
    (dir) => `${COMPONENTS}/${dir}`
);
const EXTENSIONS = ['', '.astro', '.tsx', '.ts', '/index.ts', '/index.tsx'] as const;
const FORBIDDEN_GLYPHS = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}★☆♥♡←→↗↘↑↓✕✓]/u;
const FORBIDDEN_ENTITIES = /&#(9733|9829);/;
const FORBIDDEN_CSS_ESCAPES =
    /content:\s*['"][^'"]*\\(2605|2606|2665|2661|2190|2192|2197|2198|2191|2193|2715|2713)/i;

/** Editors and managers: out of the public ficha. */
function isExcludedComponent(file: string): boolean {
    const rel = file.slice(COMPONENTS.length + 1);
    return rel.startsWith('listing/editor/') || /Manager\.client\.tsx$/.test(rel);
}

/** Resolves an import specifier to a file under `src`, or `null`. */
function resolveComponentImport(tree: SourceTree, from: string, specifier: string): string | null {
    let base: string;
    if (specifier.startsWith('@/')) base = `${WEB_SRC}/${specifier.slice(2)}`;
    else if (specifier.startsWith('.'))
        base = posix.normalize(posix.join(posix.dirname(from), specifier));
    else return null;
    for (const ext of EXTENSIONS) {
        const candidate = `${base}${ext}`;
        if (tree.exists(candidate) && !tree.isDir(candidate)) return candidate;
    }
    return null;
}

/** Non-type static import specifiers of a source file. */
function importsOf(source: string): string[] {
    return [...source.matchAll(/^\s*import\s+(?:type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]/gm)]
        .filter(([statement]) => !/^\s*import\s+type\s/.test(statement))
        .map(([, specifier]) => specifier as string);
}

/** The scanned set: pages, all of `components/listing/**`, and the followed imports. */
export function collectGlyphScan(tree: SourceTree): readonly string[] {
    const seen = new Set<string>();
    const queue: string[] = [
        ...LISTING_DETAIL_PAGES.map(({ page }) => `${WEB_SRC}/${page}`),
        ...tree
            .walk({ dir: `${COMPONENTS}/listing` })
            .filter((file) => /\.(astro|tsx?|css)$/.test(file))
            .filter((file) => !isExcludedComponent(file))
    ];
    while (queue.length > 0) {
        const file = queue.shift() as string;
        if (seen.has(file)) continue;
        seen.add(file);
        for (const specifier of importsOf(tree.read(file))) {
            const target = resolveComponentImport(tree, file, specifier);
            const followed =
                target !== null &&
                FOLLOWED_DIRS.some((dir) => target.startsWith(`${dir}/`)) &&
                !isExcludedComponent(target);
            if (followed && !seen.has(target)) queue.push(target);
        }
    }
    return [...seen].sort();
}

/** The offending lines of one file, `[]` when clean. */
export function findGlyphs(source: string): string[] {
    return stripHtmlComments(source.replace(/\/\*[\s\S]*?\*\//g, ''))
        .replace(/^\s*\/\/.*$/gm, '')
        .split('\n')
        .filter(
            (line) =>
                FORBIDDEN_GLYPHS.test(line) ||
                FORBIDDEN_ENTITIES.test(line) ||
                FORBIDDEN_CSS_ESCAPES.test(line)
        )
        .map((line) => line.trim());
}

const noGlyphRule: WebContractRule = {
    id: 'listing-detail-no-glyph-icons',
    origin: 'apps/web/test/static-guards/listing-detail-no-glyph-icons.guard.test.ts',
    check: ({ tree }) => {
        const files = collectGlyphScan(tree);
        const rels = files.map((file) => file.slice(WEB_SRC.length + 1));
        const out: string[] = [];
        for (const expected of [
            ...LISTING_DETAIL_PAGES.map(({ page }) => page),
            'components/venue/VenueReviewsPreview.astro',
            'components/experience/ExperiencePreparation.astro',
            'components/listing/header/ListingHeader.astro',
            'components/listing/location/LocationSection.astro'
        ]) {
            if (!rels.includes(expected)) out.push(`the scan misses ${expected}`);
        }
        if (rels.some((rel) => rel.startsWith('components/listing/editor/'))) {
            out.push('the scan entered components/listing/editor/');
        }
        if (rels.some((rel) => rel.endsWith('Manager.client.tsx')))
            out.push('the scan entered a Manager');
        for (const file of files) {
            for (const line of findGlyphs(tree.read(file))) out.push(`${file}: glyph in "${line}"`);
        }
        return out;
    }
};

/** Every listing-composition rule. */
export const LISTING_RULES: readonly WebContractRule[] = [
    actionBarRule,
    whatsappBrandRule,
    catalogViaHelperRule,
    sharedComponentsRule,
    noGlyphRule
];
