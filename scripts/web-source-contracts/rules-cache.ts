/**
 * @file rules-cache.ts
 * @description The photo-editor, venue WhatsApp and cache-class rules of
 * `check:web-cache-contract` (HOS-2808 T-7.3). Each rule keeps its original header.
 */

import { posix } from 'node:path';
import type { SourceTree } from '../package-scanners/core.js';
import { WEB_PAGES } from './rules-cache-session.js';
import type { WebContractRule } from './runner.js';
import { stripHtmlComments } from './strip-comments.js';

const WEB_SRC = 'apps/web/src';

// ---------------------------------------------------------------------------------------
// photo-editor-pages-are-session-blind
// ---------------------------------------------------------------------------------------

/**
 * Focused guard for HOS-2495 (AC-24), from
 * `apps/web/test/pages/photo-editor-pages-are-session-blind.guard.test.ts`. The two photo
 * editor pages render the shared `PhotoSection` island, and the island fetches its own cap
 * (`photo-allowance`) in the browser. Neither page may read the session, the allowance or the
 * effective set while it renders on the server.
 *
 * The general session-blind rule exempts everything under `[lang]/mi-cuenta/`, so it cannot
 * notice a page there growing a server-side allowance read. This rule is the narrow, second
 * requirement: it keeps that exemption intact and only pins what the two `fotos.astro` pages
 * must not do.
 *
 * Second requirement (AC-24, SSR helpers): the pages delegate to `resolveEditorPage` /
 * `resolveListingEditorPage`, so the rule also scans every local module those pages import,
 * transitively, under `src/lib` (comments excluded). On those helpers it forbids only the
 * PHOTO CAP data: the allowance, its API client and the effective set. Their session reads
 * are ALLOWED (authentication, ownership, navigation state). The scan also follows `.astro`
 * imports (layouts and components). React islands are client code and are not followed.
 *
 * Traversal stops at the `lib/api/endpoints*` and `lib/api/transforms` barrels: they DEFINE
 * every API client, so scanning them would flag the definition.
 *
 * What it does not see: reads through a module outside `src/lib` or reached by a dynamic
 * import.
 */
const PHOTO_ORIGIN = 'apps/web/test/pages/photo-editor-pages-are-session-blind.guard.test.ts';

/** The two photo editor pages, relative to `src/pages`. */
export const PHOTO_EDITOR_PAGES = [
    '[lang]/mi-cuenta/propiedades/[id]/editar/fotos.astro',
    '[lang]/mi-cuenta/comercio/[vertical]/[id]/editar/fotos.astro'
] as const;

/** What a server-rendered photo page must never mention, with the reason. */
const PHOTO_FORBIDDEN: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
    { name: 'Astro.locals (session user)', pattern: /\bAstro\.locals\b/ },
    {
        name: 'the request cookie',
        pattern: /\bcookieHeader\b|\bAstro\.cookies\b|headers\.get\(\s*['"]cookie['"]/i
    },
    { name: 'a session read', pattern: /\bparseSessionUser\b|\bgetSession\b|\bsession\b/i },
    { name: 'the photo allowance', pattern: /allowance/i },
    {
        name: 'the effective set',
        pattern: /effective-?set|\bresolveListingAccess\b|\bgetMyPlan\b|\bentitlements?\b/i
    }
];

/** Photo cap reads that no SSR helper on the photo pages' path may perform. */
const FORBIDDEN_CAP_READS: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
    { name: 'the photo allowance', pattern: /allowance/i },
    { name: 'the listing photo API client', pattern: /listing-photo-api|\blistingPhotoApi\b/i },
    {
        name: 'the effective set',
        pattern: /effective-?set|\bresolveListingAccess\b|\bgetMyPlan\b/i
    }
];

const IMPORT_RE = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

/** Removes block, line and HTML comments so prose cannot trip (or hide) a read. */
export function stripPhotoComments(source: string): string {
    return stripHtmlComments(source)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
}

/** The names of every forbidden read found in a photo page's source. */
export function findServerSideReads(source: string): readonly string[] {
    const code = stripPhotoComments(source);
    return PHOTO_FORBIDDEN.filter(({ pattern }) => pattern.test(code)).map(({ name }) => name);
}

/** Names of the cap reads found in an SSR helper's source. */
export function findCapReads(source: string): readonly string[] {
    const code = stripPhotoComments(source);
    return FORBIDDEN_CAP_READS.filter(({ pattern }) => pattern.test(code)).map(({ name }) => name);
}

/** Resolves a local import specifier to a file under `src`, or null. */
function resolveLocalImport(tree: SourceTree, from: string, spec: string): string | null {
    let base: string;
    if (spec.startsWith('@/')) base = `${WEB_SRC}/${spec.slice(2)}`;
    else if (spec.startsWith('.')) base = posix.normalize(posix.join(posix.dirname(from), spec));
    else return null;
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
        if (/\.(ts|tsx|astro)$/.test(candidate) && tree.exists(candidate)) return candidate;
    }
    return null;
}

/**
 * Every `src/lib` module and every `.astro` layout/component reachable from `entries` by
 * local imports, with its raw source. React islands (`.tsx` outside `src/lib`) are not
 * followed.
 */
export function collectLibClosure(
    tree: SourceTree,
    entries: readonly string[]
): ReadonlyMap<string, string> {
    const seen = new Set<string>();
    const queue = [...entries];
    while (queue.length > 0) {
        const file = queue.pop() as string;
        const source = stripPhotoComments(tree.read(file));
        for (const match of source.matchAll(IMPORT_RE)) {
            const target = resolveLocalImport(tree, file, match[1] as string);
            if (!target || seen.has(target)) continue;
            const rel = target.slice(WEB_SRC.length + 1);
            if (!rel.endsWith('.astro') && !rel.startsWith('lib/')) continue;
            if (/^lib\/api\/(endpoints|transforms)/.test(rel)) continue;
            seen.add(target);
            queue.push(target);
        }
    }
    return new Map([...seen].map((file) => [file, tree.read(file)]));
}

const photoRule: WebContractRule = {
    id: 'photo-editor-pages-are-session-blind',
    origin: PHOTO_ORIGIN,
    check: ({ tree }) => {
        const out: string[] = [];
        const entries = PHOTO_EDITOR_PAGES.map((page) => `${WEB_PAGES}/${page}`);
        for (const file of entries) {
            for (const read of findServerSideReads(tree.read(file))) out.push(`${file}: ${read}`);
        }
        const closure = collectLibClosure(tree, entries);
        const names = [...closure.keys()].map((file) => file.slice(WEB_SRC.length + 1));
        // Non-vacuous traversal: the real SSR helper chain must be walked.
        for (const expected of [
            'lib/editor/resolve-editor-page.ts',
            'lib/editor/resolve-listing-editor-page.ts',
            'layouts/EditorSectionLayout.astro',
            'layouts/ListingEditorSectionLayout.astro'
        ]) {
            if (!names.includes(expected)) out.push(`the helper closure misses ${expected}`);
        }
        if (names.some((name) => name.endsWith('PhotoSection.client.tsx'))) {
            out.push('the helper closure followed the PhotoSection island');
        }
        for (const [file, source] of closure) {
            for (const read of findCapReads(source)) out.push(`${file}: reads ${read}`);
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// venue-whatsapp-session-blind
// ---------------------------------------------------------------------------------------

/**
 * Source-read guard for the venue WhatsApp button (HOS-2256, AC-19, AC-20), from
 * `apps/web/test/pages/venue-whatsapp-session-blind.test.ts`: the venue page and its
 * WhatsApp wrapper never read the session, the number is never read off `contactInfo`, and
 * the island is the only place that talks to the protected endpoint (HOS-2709: only islands
 * ask for the number).
 */
const venueWhatsappRule: WebContractRule = {
    id: 'venue-whatsapp-session-blind',
    origin: 'apps/web/test/pages/venue-whatsapp-session-blind.test.ts',
    check: ({ tree }) => {
        const read = (rel: string): string => tree.read(`${WEB_SRC}/${rel}`);
        const page = read('pages/[lang]/comer-y-salir/[slug].astro');
        const wrapper = read('components/venue/VenueWhatsAppContact.astro');
        const experiencePage = read('pages/[lang]/experiencias/[slug].astro');
        const accommodationPage = read('pages/[lang]/alojamientos/[slug].astro');
        const experienceSection = read('components/experience/ExperienceContactSection.astro');
        const island = read('components/venue/VenueWhatsAppButton.client.tsx');
        const hook = read('hooks/use-listing-whatsapp.ts');
        const contactBlock = read('lib/listing-contact/listing-contact-block.ts');
        const out: string[] = [];
        const sessionBlind: ReadonlyArray<readonly [string, string]> = [
            ['page', page],
            ['wrapper', wrapper],
            ['experience page', experiencePage],
            ['experience contact section', experienceSection],
            ['accommodation page', accommodationPage]
        ];
        for (const [name, source] of sessionBlind) {
            if (/Astro\.locals\.(user|session)/.test(source))
                out.push(`the ${name} reads Astro.locals`);
            if (/getSession|Astro\.cookies|Astro\.request\.headers/.test(source)) {
                out.push(`the ${name} reads the session, cookies or request headers`);
            }
        }
        if (!/<VenueWhatsAppButton\s+client:idle/.test(wrapper)) {
            out.push('the wrapper must mount <VenueWhatsAppButton client:idle');
        }
        if (!island.includes('useListingWhatsapp'))
            out.push('the island must use useListingWhatsapp');
        for (const call of [
            'protectedVenuesApi.getWhatsApp',
            'protectedExperiencesApi.getWhatsApp',
            'protectedAccommodationsApi.getWhatsApp'
        ]) {
            if (!hook.includes(call)) out.push(`the hook must call ${call}`);
        }
        if (page.includes('getWhatsApp')) out.push('the venue page calls getWhatsApp');
        if (wrapper.includes('getWhatsApp')) out.push('the wrapper calls getWhatsApp');
        for (const [name, source] of [
            ['venue page', page],
            ['experience page', experiencePage],
            ['accommodation page', accommodationPage]
        ] as const) {
            if (/getWhatsApp|wa\.me|buildWhatsAppLink/.test(source)) {
                out.push(`the ${name} calls a WhatsApp endpoint or builds a wa.me link`);
            }
        }
        if (/contactInfo\??\.whatsapp/.test(contactBlock)) {
            out.push('the contact block reads whatsapp off contactInfo');
        }
        if (/socialNetworks\??\.whatsapp/.test(contactBlock)) {
            out.push('the contact block reads whatsapp off socialNetworks');
        }
        const signIn = island.slice(island.indexOf('href={signInHref}'), island.indexOf('loading'));
        if (signIn.includes('data-interaction-kind')) {
            out.push('the sign-in link carries data-interaction-kind');
        }
        const code = island.replace(/\/\*[\s\S]*?\*\//g, '');
        const tracked = code.match(/data-interaction-kind="WHATSAPP_CLICK"/g)?.length ?? 0;
        if (tracked !== 1)
            out.push(`the island carries ${tracked} tracked WhatsApp links, expected 1`);
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// cache-class-matches-tag
// ---------------------------------------------------------------------------------------

/**
 * A page's cache class agrees with the tag it declares (HOS-426), from
 * `apps/web/test/static-guards/cache-class-matches-tag.test.ts`.
 *
 * WHAT IT DOES NOT DO, because the compiler does: assert that every `applyCacheHeaders` call
 * passes a `cacheClass`, or that it is one of the five classes (`astro check` in CI).
 *
 * WHAT IT DOES DO is the part no type can express: whether the class a page declared is the
 * class its invalidation mechanism implies. `site-config` means "only a deploy changes this",
 * `pricing` means "a plan write changes this".
 *
 * THE PREDICATE IS A BICONDITIONAL OVER THREE CLASSES, NOT FIVE. `static`, `home` and
 * `pricing` each map 1:1 to a distinctive tag. `catalog` and `detail` are deliberately NOT
 * checked: a listing scoped to one entity legitimately carries both a collection tag and that
 * entity's tags, so no source-level rule separates them without lying.
 *
 * FAILURE MODE IS FAIL-CLOSED AND NOISY, by choice: the scan reads the call's argument text
 * verbatim, comments included. A false alarm is dismissed by a human; stripping comments
 * risks eating the code under test.
 */

/** Tags that pin a class, in both directions. */
export const TAG_TO_REQUIRED_CLASS = [
    { token: 'CACHE_TAG_SITE_CONFIG', cacheClass: 'static' },
    { token: 'CACHE_TAG_HOME', cacheClass: 'home' },
    { token: 'CACHE_TAG_PRICING', cacheClass: 'pricing' }
] as const;

/**
 * The argument text of every `applyCacheHeaders(` call in a source, by balancing parentheses
 * from the opening one (a regex truncates at the first nested `)` or runs past).
 */
export function extractCacheCallArguments(source: string): readonly string[] {
    const calls: string[] = [];
    const needle = 'applyCacheHeaders(';
    let searchFrom = 0;
    while (true) {
        const start = source.indexOf(needle, searchFrom);
        if (start === -1) break;
        const openParen = start + needle.length - 1;
        let depth = 0;
        let end = -1;
        for (let i = openParen; i < source.length; i += 1) {
            const char = source[i];
            if (char === '(') depth += 1;
            else if (char === ')') {
                depth -= 1;
                if (depth === 0) {
                    end = i;
                    break;
                }
            }
        }
        if (end === -1) break;
        calls.push(source.slice(openParen + 1, end));
        searchFrom = end;
    }
    return calls;
}

/** The class literal a call declares, or `null` when it is not a plain literal. */
export function declaredClassOf(args: string): string | null {
    return args.match(/cacheClass:\s*'([a-z]+)'/)?.[1] ?? null;
}

const cacheClassRule: WebContractRule = {
    id: 'cache-class-matches-tag',
    origin: 'apps/web/test/static-guards/cache-class-matches-tag.test.ts',
    check: ({ tree }) => {
        const calls = tree
            .walk({ dir: WEB_PAGES })
            .filter((file) => file.endsWith('.astro') || file.endsWith('.ts'))
            .flatMap((file) =>
                extractCacheCallArguments(tree.read(file)).map((args) => ({ file, args }))
            );
        const out: string[] = [];
        // A scan that silently matched nothing reads exactly like a clean pass.
        if (calls.length <= 30)
            out.push(`found ${calls.length} applyCacheHeaders call(s), expected > 30`);
        for (const { token, cacheClass } of TAG_TO_REQUIRED_CLASS) {
            for (const call of calls) {
                const declared = declaredClassOf(call.args);
                if (call.args.includes(token) && declared !== cacheClass) {
                    out.push(`${call.file} declares ${declared}: ${token} pins "${cacheClass}"`);
                }
                if (declared === cacheClass && !call.args.includes(token)) {
                    out.push(
                        `${call.file}: the "${cacheClass}" class is only correct for ${token}`
                    );
                }
            }
        }
        return out;
    }
};

/** The photo-editor, venue WhatsApp and cache-class rules. */
export const CACHE_RULES: readonly WebContractRule[] = [
    photoRule,
    venueWhatsappRule,
    cacheClassRule
];
