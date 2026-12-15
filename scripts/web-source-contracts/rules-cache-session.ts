/**
 * @file rules-cache-session.ts
 * @description The session-blind rules of `check:web-cache-contract` (HOS-2808 T-7.3), ported
 * from `apps/web/test/pages/cacheable-pages-are-session-blind.guard.test.ts` (HOS-369 WB0-6,
 * extended by WB0-7). Its header, kept:
 *
 * Wave B0 de-personalized the public catalog pages so their HTML is identical for every
 * visitor, which is what makes them safe to share from a Cloudflare edge cache. That
 * property is invisible at runtime until it breaks, and it breaks silently: one
 * `Astro.locals.user` read added to a listing page months from now would start baking one
 * visitor's state into HTML served to everyone, with no error and nothing in the logs.
 *
 * The guard is **fail-closed**: every page under `src/pages` is session-blind by default and
 * an exemption must be added here, by path, with a reason. A new public page is therefore
 * guarded the moment it is created — the opposite of an allowlist.
 *
 * ## What this guard does NOT cover
 *
 * 1. **Indirect session reads.** It matches source text. A page that reads the session
 *    through a helper (`page-helpers.ts`, a new `getViewer()` util) is invisible to it. It
 *    checks the two mechanisms that exist today: `Astro.locals.user` and SSR calls to the
 *    protected bookmark endpoints. The one indirect form it DOES catch is a cookie forwarded
 *    out of frontmatter (`suscriptores/checkout`, the old `NextEventsSection`).
 * 2. **Other personalized APIs.** `userBookmarksApi` is enumerated because it is what Wave
 *    B0 removed. A different protected client called from a guarded page's frontmatter
 *    would pass.
 * 3. **The rendered response.** It never renders a page. Server-rendered `.astro` components
 *    are therefore checked as their own guarded set; React islands (`.tsx`) are excluded.
 * 4. **The Cloudflare side.** Cache eligibility, cache keys, and the session-cookie bypass
 *    live in a Cache Rule, not in this repo (W1-2).
 * 5. **The shell.** `BaseLayout`, `Header` and `Footer` read the visitor too, and this sweep
 *    does not cover `src/layouts` on purpose: the shell MUST read the visitor on
 *    `/mi-cuenta` and `/auth`. Whether `Astro.locals.user` is POPULATED on a cacheable route
 *    at all is asserted in `apps/web/test/lib/cacheable-routes-parse-no-session.guard.test.ts`
 *    (HOS-369 W1-2a). This one proves a page bakes nothing, that one proves there was
 *    nothing to bake.
 *
 * The in-file non-vacuity cases of the original (synthetic sources the detectors must flag)
 * are in `scripts/__tests__/check-web-cache-contract.test.ts`.
 */

import { relativeTo, type SourceTree } from '../package-scanners/core.js';
import { astroFilesUnder, type WebContractRule } from './runner.js';

const ORIGIN = 'apps/web/test/pages/cacheable-pages-are-session-blind.guard.test.ts';
/** `apps/web/src/pages`. */
export const WEB_PAGES = 'apps/web/src/pages';
/** `apps/web/src/components`. */
export const WEB_COMPONENTS = 'apps/web/src/components';

/**
 * Pages allowed to read the visitor's session, by path prefix relative to `src/pages`. Every
 * entry needs a reason: this list is the escape hatch, and an escape hatch nobody justifies
 * is where the fail-open hides.
 */
export const SESSION_AWARE_PREFIXES: ReadonlyArray<{
    readonly prefix: string;
    readonly reason: string;
}> = [
    {
        prefix: '[lang]/mi-cuenta/',
        reason: 'The account area IS the personalized surface. Never cacheable.'
    },
    {
        prefix: '[lang]/auth/',
        reason:
            'Sign-in / sign-up redirect an already-authenticated visitor, and sign-in renders ' +
            'the signed-in email in its "already signed in" interstitial (BETA-216). Safe ' +
            'because these pages set no cache headers and the Cloudflare cache rule bypasses ' +
            'requests that carry the session cookie.'
    },
    {
        prefix: '[lang]/feedback/',
        reason: 'The feedback form attributes a report to its author.'
    },
    {
        prefix: '[lang]/publicar',
        reason: 'Host/venue/experience onboarding funnels branch on whether the visitor already has an account.'
    },
    {
        prefix: '[lang]/newsletter/',
        reason: 'Unsubscribe confirms against the signed-in visitor when there is one.'
    },
    {
        prefix: '[lang]/suscriptores/checkout/',
        reason:
            'A payment flow, bound to the paying visitor. It resolves the session itself via ' +
            'parseSessionUser({ cookieHeader }) rather than Astro.locals, which is precisely ' +
            'the indirect read documented as a blind spot above — the cookieHeader detector is ' +
            'what catches it, so this exemption is deliberate rather than an oversight.'
    },
    {
        prefix: 'qr/',
        reason:
            'HOS-1141. The printed-QR redirect forwards the visitor Cookie to the API, which ' +
            'trips the cookieHeader detector. Three facts make it safe, each MEASURED rather ' +
            'than argued. (1) NEVER CACHED, and the guarantee is on the SHIPPED RESPONSE, not ' +
            'on the applyCacheHeaders call: cacheable:false writes Cache-Control ' +
            '"private, no-cache" onto Astro.response.headers, and the page builds its 302 by ' +
            'hand as new Headers(Astro.response.headers) precisely so the demotion survives. ' +
            'Measured on the real 302: Cache-Control "private, no-cache" and ' +
            'isEdgeCacheableControl() false — while an Astro.redirect-style response carries a ' +
            'null Cache-Control, which is exactly why that helper is not used. (2) THE COOKIE ' +
            'DOES NOT ALTER THE RESPONSE: a guest and a signed-in scanner receive ' +
            'byte-identical status and body for the same slug (measured), because the Location ' +
            'comes from the qr_codes row and never from the session; and a failing actor path ' +
            'degrades to a guest actor instead of 503ing (ACTOR_OPTIONAL_PATH_PATTERNS), so ' +
            'the session cannot change the outcome even when it breaks. (3) WHAT IT IS FOR: ' +
            'populating the nullable qr_code_scans.user_id metric column. The cookie affects ' +
            'the METRIC ROW, not the response body — there is no visitor state to bake into ' +
            'anything shared.'
    }
];

/**
 * Pages Wave B0 deliberately left personalized, to be de-personalized in WB0-7. WB0-7 landed
 * and this list is EMPTY, which is the point; it is kept so the "this list is empty" check
 * keeps failing if anyone reaches for it to unblock a future personalized page.
 */
export const PENDING_WB0_7: ReadonlyArray<string> = [];

/**
 * Server-rendered `.astro` components that may still resolve the visitor. Empty since WB0-7:
 * its three Wave B0 entries never violated either detector, so the list granted an exemption
 * nothing needed. The honesty check requires an exempt component to actually violate.
 */
export const SESSION_AWARE_COMPONENTS: ReadonlyArray<{
    readonly path: string;
    readonly reason: string;
}> = [];

/** Pages Wave B0 de-personalized, named so a rename cannot drop them from the guarded set. */
const MUST_BE_GUARDED: readonly string[] = [
    '[lang]/alojamientos/index.astro',
    '[lang]/alojamientos/mapa.astro',
    '[lang]/destinos/index.astro',
    '[lang]/eventos/index.astro',
    '[lang]/eventos/[slug].astro',
    '[lang]/experiencias/index.astro',
    '[lang]/comer-y-salir/index.astro',
    '[lang]/comer-y-salir/rubro/[rubro]/index.astro',
    '[lang]/experiencias/tipo/[type]/index.astro',
    '[lang]/publicaciones/index.astro',
    '[lang]/publicaciones/[slug].astro'
];

/** The two detail pages WB0-7 de-personalized (the pending list used to hold them). */
const FORMERLY_PENDING: readonly string[] = [
    '[lang]/alojamientos/[slug].astro',
    '[lang]/destinos/[...path].astro'
];

/**
 * Whether a page (path relative to `src/pages`) is expected to be session-blind: not exempt
 * by prefix, and not pending WB0-7.
 */
export function isGuardedPage(path: string): boolean {
    if (PENDING_WB0_7.includes(path)) return false;
    return !SESSION_AWARE_PREFIXES.some((entry) => path.startsWith(entry.prefix));
}

/**
 * Strips HTML, block and line comments before matching. Without this the guard reads prose
 * as code, wrong in both directions. The line-comment pattern requires the `//` not to
 * follow a `:` so URLs survive.
 */
export function stripSessionComments(source: string): string {
    return source
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:])\/\/[^\n]*/gm, '$1');
}

/**
 * Session reads a guarded page must not contain: the direct `Astro.locals.user`, the
 * destructured `const { user } = Astro.locals`, and the ALIASED `const locals = Astro.locals
 * as { … }` (`Footer.astro`'s old form). `Astro.locals.locale as SupportedLocale` is a
 * property cast and is deliberately not matched.
 */
export function findSessionReads(rawSource: string): readonly string[] {
    const source = stripSessionComments(rawSource);
    const hits: string[] = [];
    if (/Astro\.locals\.user/.test(source)) hits.push('Astro.locals.user');
    if (/const\s*\{[^}]*\buser\b[^}]*\}\s*=\s*Astro\.locals/.test(source)) {
        hits.push('destructured user from Astro.locals');
    }
    if (/=\s*Astro\.locals\s*(?:as\b|;)/.test(source)) hits.push('aliased Astro.locals');
    return hits;
}

/**
 * Per-visitor API calls a guarded page must not make server-side: the bookmark checks Wave
 * B0 removed, and `cookieHeader` (forwarding the visitor's cookie to ANY API).
 */
export function findPersonalizedFetches(rawSource: string): readonly string[] {
    const source = stripSessionComments(rawSource);
    const hits: string[] = [];
    if (/userBookmarksApi\s*\.\s*(checkBulk|checkStatus)/.test(source)) {
        hits.push('SSR userBookmarksApi check');
    }
    if (/cookieHeader/.test(source)) hits.push('cookieHeader forwarded from frontmatter');
    return hits;
}

/** Every `.astro` file under `dir`, keyed by its path relative to `dir`. */
function readAstro(tree: SourceTree, dir: string): ReadonlyMap<string, string> {
    return new Map(
        astroFilesUnder({ tree, dir }).map((file) => [
            relativeTo({ base: dir, path: file }),
            tree.read(file)
        ])
    );
}

/** The page half: pages under `src/pages` are session-blind unless exempt by prefix. */
const pagesRule: WebContractRule = {
    id: 'cacheable-pages-are-session-blind',
    origin: ORIGIN,
    check: ({ tree }) => {
        const pages = readAstro(tree, WEB_PAGES);
        const paths = [...pages.keys()];
        const out: string[] = [];
        // Non-vacuity, first line: a broken walk would make every check pass over nothing.
        if (pages.size <= 50) out.push(`found ${pages.size} page(s), expected > 50`);
        const guarded = paths.filter(isGuardedPage);
        // Second line: an over-broad exemption prefix would empty the guarded set.
        if (guarded.length <= 25) {
            out.push(`guards ${guarded.length} page(s), expected > 25`);
        }
        for (const path of MUST_BE_GUARDED) {
            if (!pages.has(path)) out.push(`${path}: page not found (renamed or moved?)`);
            if (!isGuardedPage(path)) out.push(`${path}: must be guarded`);
        }
        for (const path of guarded) {
            const source = pages.get(path) ?? '';
            for (const hit of findSessionReads(source)) out.push(`${path}: reads ${hit}`);
            for (const hit of findPersonalizedFetches(source)) out.push(`${path}: ${hit}`);
        }
        if (PENDING_WB0_7.length > 0) {
            out.push(`PENDING_WB0_7 must stay empty, holds [${PENDING_WB0_7.join(', ')}]`);
        }
        for (const path of FORMERLY_PENDING) {
            if (!pages.has(path)) out.push(`${path}: page not found (renamed or moved?)`);
            if (!isGuardedPage(path)) out.push(`${path}: must be guarded`);
        }
        for (const entry of SESSION_AWARE_PREFIXES) {
            if (entry.reason.length <= 20) out.push(`${entry.prefix}: exemption reason too short`);
            // A prefix matching nothing is dead weight that hides its own over-breadth.
            if (!paths.some((path) => path.startsWith(entry.prefix))) {
                out.push(`${entry.prefix}: exemption prefix matches no page`);
            }
        }
        return out;
    }
};

/** The component half: a personalized component poisons every page that renders it. */
const componentsRule: WebContractRule = {
    id: 'server-components-are-session-blind',
    origin: ORIGIN,
    check: ({ tree }) => {
        const components = readAstro(tree, WEB_COMPONENTS);
        const out: string[] = [];
        if (components.size <= 30) out.push(`found ${components.size} component(s), expected > 30`);
        const exempt = new Set(SESSION_AWARE_COMPONENTS.map((entry) => entry.path));
        for (const [path, source] of components) {
            if (exempt.has(path)) continue;
            const hits = [...findSessionReads(source), ...findPersonalizedFetches(source)];
            for (const hit of hits) out.push(`components/${path}: ${hit}`);
        }
        for (const entry of SESSION_AWARE_COMPONENTS) {
            const source = components.get(entry.path);
            if (source === undefined) {
                out.push(`${entry.path}: exempt component not found`);
                continue;
            }
            if (entry.reason.length <= 20) out.push(`${entry.path}: exemption reason too short`);
            // An exemption for a component that does not violate protects nothing.
            if ([...findSessionReads(source), ...findPersonalizedFetches(source)].length === 0) {
                out.push(`${entry.path}: exempt but violates nothing (inert exemption)`);
            }
        }
        return out;
    }
};

/** The session-blind rules of the cache contract. */
export const SESSION_BLIND_RULES: readonly WebContractRule[] = [pagesRule, componentsRule];
