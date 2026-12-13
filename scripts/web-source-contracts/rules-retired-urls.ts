/**
 * @file rules-retired-urls.ts
 * @description The retired-URL rules of `check:web-retired-surfaces` (HOS-2808 T-7.3):
 * superseded publish URLs, the removed old-billing pages and the retired pricing URLs. Each
 * keeps its original header. Retired paths are spelled by concatenation so this module is
 * not itself a file naming them.
 *
 * Two originals listed candidates with `git grep` (tracked files only). Here they walk the
 * same roots instead, skipping the git-ignored build directories (`dist`, `build`, `.astro`,
 * …) and app-level `coverage/` output, so the overlay fixtures can plant a file. A walk also
 * sees an untracked source file, which is stricter.
 *
 * Blind spot kept from the originals: their pathspecs (`scripts/` + `**` + `/*.ts` and the
 * same under `apps/web/src`) had no `:(glob)` magic, so git matched them with fnmatch, where
 * `**` followed by a slash needs at least one directory. A file directly under the root
 * (`scripts/x.ts`, `apps/web/src/middleware.ts`) was never searched. The walk reproduces
 * that (`nested`) instead of widening the scope, which would have needed a new exemption
 * (`scripts/check-venue-retired-word.ts` names the retired restaurant publish path inside
 * the regex it detects with).
 */

import type { SourceTree } from '../package-scanners/core.js';
import { WEB_SRC } from './rules-retired-files.js';
import type { WebContractRule } from './runner.js';

/** Strips HTML comments with one left-to-right scan (a regex can splice a new opener). */
export function stripHtmlComments(src: string): string {
    let out = '';
    let cursor = 0;
    for (;;) {
        const open = src.indexOf('<!--', cursor);
        if (open === -1) return out + src.slice(cursor);
        out += src.slice(cursor, open);
        const close = src.indexOf('-->', open + 4);
        if (close === -1) return out;
        cursor = close + 3;
    }
}

/** Block, HTML and line comments removed (a `//` after `:` is a URL and stays). */
export function stripPublishComments(src: string): string {
    return stripHtmlComments(src.replace(/\/\*[\s\S]*?\*\//g, '')).replace(
        /(^|[^:])\/\/.*$/gm,
        '$1'
    );
}

// ---------------------------------------------------------------------------------------
// no-links-to-superseded-publish-urls
// ---------------------------------------------------------------------------------------

/**
 * No source file may link to a URL HOS-1156 retired (AC-18), from
 * `apps/web/test/static-guards/no-links-to-superseded-publish-urls.guard.test.ts`.
 *
 * The call sites were repointed in the same change; this is what stops the SIXTH one from
 * riding the redirect until its target moves again. HOS-1032 turned the old publish pages into
 * 301s and repointed eighteen call sites; one was the header's "Publicar" button, the target
 * was a SALES page, and nothing failed, because a link to a redirect looks exactly like a link.
 *
 * **A link to a redirect is a link whose destination somebody else can move.**
 *
 * Exempt: the retired pages themselves (a redirect names its own route), the sitemap's
 * exclusion map, the login-gate exemption and the redirect map. Nothing else. Sources are
 * read STRIPPED, so a comment explaining a retirement is neither a violation nor a hiding
 * place.
 */
const PUB = 'publicar';
/** Split so this file never names the retired word or path it guards against. */
const GASTRO = 'gastro';
const COMERCIO = 'mi-cuenta/comercio';
export const SUPERSEDED_PUBLISH_PATHS: ReadonlyArray<{
    readonly path: string;
    readonly replacement: string;
}> = [
    { path: `${PUB}/nueva`, replacement: PUB },
    // The bare picker itself 301s to the mi-cuenta/publica hub (HOS-2602).
    { path: `${COMERCIO}/nuevo`, replacement: `${PUB}/{vertical page}` },
    { path: `${PUB}-restaurante`, replacement: `${PUB}/comer-y-salir` },
    { path: `${PUB}/${GASTRO}nomia`, replacement: `${PUB}/comer-y-salir` },
    { path: `${PUB}-experiencia`, replacement: `${PUB}/experiencias` }
];

/** Files allowed to name a superseded URL (relative to `src/`), each for a stated reason. */
export const SUPERSEDED_EXEMPT: Readonly<Record<string, string>> = {
    [`pages/[lang]/${PUB}/nueva.astro`]: 'The 301 itself — a redirect names its own route.',
    [`pages/[lang]/${PUB}-restaurante/index.astro`]: 'The 301 itself.',
    [`pages/[lang]/${PUB}-experiencia/index.astro`]: 'The 301 itself.',
    ['pages/[lang]/mi-cuenta/comercio/' + 'nuevo/index.astro']: 'The 301 itself.',
    ['pages/[lang]/mi-cuenta/comercio/' + 'nuevo/[vertical].astro']: 'The 301 itself.',
    'lib/seo/static-sitemap-pages.ts':
        'Classifies retired URLs as redirect-only so the sitemap never advertises one.',
    'lib/routes.ts': 'PUBLIC_REDIRECT_PATHS names the retired path it exempts from the login gate.',
    'lib/legacy-redirects.ts': 'The redirect map must name the old route prefixes it resolves.'
};

const supersededPublishRule: WebContractRule = {
    id: 'no-links-to-superseded-publish-urls',
    origin: 'apps/web/test/static-guards/no-links-to-superseded-publish-urls.guard.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        const files = tree.walk({ dir: WEB_SRC }).filter((file) => /\.(ts|tsx|astro)$/.test(file));
        // Non-vacuity: a broken walk would report a clean bill of health over an empty set.
        if (files.length <= 300) out.push(`walked ${files.length} file(s), expected > 300`);
        const relatives = new Set(files.map((file) => file.slice(WEB_SRC.length + 1)));
        for (const exempt of Object.keys(SUPERSEDED_EXEMPT)) {
            if (!relatives.has(exempt)) out.push(`${exempt} is exempted but does not exist`);
        }
        for (const { path, replacement } of SUPERSEDED_PUBLISH_PATHS) {
            for (const rel of relatives) {
                if (SUPERSEDED_EXEMPT[rel]) continue;
                if (stripPublishComments(tree.read(`${WEB_SRC}/${rel}`)).includes(path)) {
                    out.push(
                        `${rel}: links to the retired /${path}/ — repoint at /${replacement}/`
                    );
                }
            }
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// Shared line scan (the `git grep -n --fixed-strings` of the originals)
// ---------------------------------------------------------------------------------------

/** Directory names that are git-ignored build output in every workspace. */
const IGNORED_BUILD_DIRS = new Set([
    'dist',
    'build',
    'tmp',
    '.astro',
    '.turbo',
    '.output',
    '.vinxi',
    '.tanstack',
    '.vite',
    '.next',
    '.nitro',
    '.vercel',
    '.expo',
    'test-results'
]);

/** The files under `dir` a `git grep` pathspec would see (build output skipped). */
export function scannedFiles(args: {
    readonly tree: SourceTree;
    readonly dir: string;
    readonly extension: RegExp;
    /** fnmatch semantics of the originals' pathspecs: only files at least one directory below `dir`. */
    readonly nested?: boolean;
}): readonly string[] {
    return args.tree
        .walk({ dir: args.dir, skipDir: (name) => IGNORED_BUILD_DIRS.has(name) })
        .filter((file) => args.extension.test(file))
        .filter((file) => !args.nested || file.slice(args.dir.length + 1).includes('/'))
        .filter((file) => !/^(apps|packages)\/[^/]+\/coverage\//.test(file));
}

/** `file:line` of every line of `files` that names `needle` and is not prose. */
export function linesNaming(args: {
    readonly tree: SourceTree;
    readonly files: readonly string[];
    readonly needle: string;
    readonly commentLine: RegExp;
}): readonly string[] {
    const found: string[] = [];
    for (const file of args.files) {
        const text = args.tree.read(file);
        if (!text.includes(args.needle)) continue;
        text.split('\n').forEach((line, index) => {
            if (line.includes(args.needle) && !args.commentLine.test(line)) {
                found.push(`${file}:${index + 1}`);
            }
        });
    }
    return found;
}

// ---------------------------------------------------------------------------------------
// removed-old-billing-urls
// ---------------------------------------------------------------------------------------

/**
 * Static half of TEST:B13a:22 (AC:B13a:20, AC:B13a:21), from
 * `apps/web/test/static-guards/removed-old-billing-urls.guard.test.ts`: the web pages of the
 * old billing are gone, and no web source links to them.
 *
 * TEST:B13a:22 itself is an e2e (`apps/e2e/tests/guest/guest-09-old-billing-surfaces.spec.ts`).
 * This is the fast, always-on twin of the "nothing links to them" half, plus the half an e2e
 * cannot see: that the page FILES are gone, not merely unreachable.
 *
 * What it does not claim: it matches source text, so it cannot see a URL assembled from
 * fragments. It is scoped to `apps/web`: e-mail templates are covered by
 * `apps/web/test/integration/email-link-targets.guard.test.ts`.
 */
const LANG_PAGES = `${WEB_SRC}/pages/[lang]`;
const CHECKOUT = 'suscriptores/checkout';
export const REMOVED_PAGE_DIRS: readonly string[] = [
    'mi-cuenta/' + 'addons',
    'mi-cuenta/' + 'canjear',
    'partners/' + 'checkout',
    'planes/' + 'aliados'
];
export const REMOVED_PAGE_FILES: readonly string[] = [
    `${CHECKOUT}/success.astro`,
    `${CHECKOUT}/failure.astro`,
    `${CHECKOUT}/pending.astro`
];
export const REMOVED_BILLING_PATHS: readonly string[] = [
    ...REMOVED_PAGE_DIRS,
    `${CHECKOUT}/success`,
    `${CHECKOUT}/failure`,
    `${CHECKOUT}/pending`
];
const BILLING_COMMENT_LINE = /^\s*(\*|\/\/|\/\*)/;

/** The `apps/web` sources the original's `git grep` pathspecs named, tests excluded. */
function oldBillingCandidates(tree: SourceTree): readonly string[] {
    const src = scannedFiles({
        tree,
        dir: WEB_SRC,
        extension: /\.(ts|tsx|astro|mjs)$/,
        nested: true
    });
    const scripts = scannedFiles({
        tree,
        dir: 'apps/web/scripts',
        extension: /\.(ts|mjs|json)$/,
        nested: true
    });
    const config = tree.exists('apps/web/astro.config.mjs') ? ['apps/web/astro.config.mjs'] : [];
    return [...src, ...scripts, ...config].filter(
        (file) => !/\.test\.(ts|tsx)$/.test(file) && !file.includes('/__tests__/')
    );
}

const removedBillingRule: WebContractRule = {
    id: 'removed-old-billing-urls',
    origin: 'apps/web/test/static-guards/removed-old-billing-urls.guard.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        for (const dir of REMOVED_PAGE_DIRS) {
            if (tree.isDir(`${LANG_PAGES}/${dir}`) || tree.exists(`${LANG_PAGES}/${dir}`)) {
                out.push(`src/pages/[lang]/${dir}: must not exist`);
            }
        }
        for (const file of REMOVED_PAGE_FILES) {
            if (tree.exists(`${LANG_PAGES}/${file}`))
                out.push(`src/pages/[lang]/${file}: must not exist`);
        }
        // A real pages tree: a page that stays is found.
        for (const kept of ['mi-cuenta/suscripcion/index.astro', `${CHECKOUT}/index.astro`]) {
            if (!tree.exists(`${LANG_PAGES}/${kept}`))
                out.push(`src/pages/[lang]/${kept}: missing`);
        }
        const files = oldBillingCandidates(tree);
        for (const path of REMOVED_BILLING_PATHS) {
            const found = linesNaming({
                tree,
                files,
                needle: path,
                commentLine: BILLING_COMMENT_LINE
            });
            for (const line of found) out.push(`${line}: links to the removed ${path}`);
        }
        // Actually searches the tree: a live path is found.
        const live = linesNaming({
            tree,
            files,
            needle: 'mi-cuenta/suscripcion',
            commentLine: BILLING_COMMENT_LINE
        });
        if (live.length === 0) out.push('the scan found no line naming mi-cuenta/suscripcion');
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// retired-pricing-urls
// ---------------------------------------------------------------------------------------

/**
 * No source file in the repo may name one of the pricing URLs HOS-1032 turned into 301s
 * (AC-51), from `apps/web/test/static-guards/retired-pricing-urls.guard.test.ts`.
 *
 * There was a careful pass. It repointed eighteen call sites and missed fourteen, clustered
 * where a pass looks least: outside `apps/web` (`trial.service.ts`, an e-mail template), and
 * in four copies of one literal (the compare family). No test could catch them, because a
 * link to a redirect is not broken; for `trial.service.ts` it DROPPED A QUERY STRING.
 *
 * What it does not claim: it matches source text, so it cannot catch a URL assembled from
 * fragments or one that arrives from the database.
 */
const SUS = 'suscriptores';
export const RETIRED_PRICING_PATHS: readonly string[] = [
    `${SUS}/planes/anfitriones`,
    `${SUS}/planes/turistas`,
    `${SUS}/planes/comparar`,
    `${SUS}/turistas/comparar`,
    `${SUS}/propietarios`,
    `${PUB}-restaurante`,
    `${PUB}-experiencia`
];

/** Files allowed to name a retired path: their JOB is to know the old URL. */
export const RETIRED_PRICING_ALLOWED: readonly RegExp[] = [
    // The redirect pages themselves.
    /^apps\/web\/src\/pages\/\[lang\]\/suscriptores\//,
    /^apps\/web\/src\/pages\/\[lang\]\/publicar-(restaurante|experiencia)\//,
    // The sitemap's exclusion map.
    /^apps\/web\/src\/lib\/seo\/static-sitemap-pages\.ts$/,
    // Tests: asserting a retired URL is how they guard it.
    /\.test\.(ts|tsx)$/,
    /^apps\/web\/test\//
];

/**
 * Prose about the old URL rather than a link to it: a line starting with a comment marker
 * (Biome formats a block comment's continuation lines with `*`).
 */
const PRICING_COMMENT_LINE = /^\s*(\*|\/\/|\/\*|#|-{2,})/;

/** The files the original's `git grep` pathspecs named (CODE only, no markdown). */
function pricingCandidates(tree: SourceTree): readonly string[] {
    return [
        ...scannedFiles({ tree, dir: 'apps', extension: /\.(ts|tsx|astro|json)$/, nested: true }),
        ...scannedFiles({
            tree,
            dir: 'packages',
            extension: /\.(ts|tsx|astro|json)$/,
            nested: true
        }),
        ...scannedFiles({ tree, dir: 'scripts', extension: /\.(ts|sh)$/, nested: true })
    ];
}

/** Every candidate file naming `path` on a non-comment line, minus the allowlist. */
export function pricingOffenders(
    tree: SourceTree,
    path: string,
    candidates: readonly string[] = pricingCandidates(tree)
): readonly string[] {
    const files = new Set(
        linesNaming({
            tree,
            files: candidates,
            needle: path,
            commentLine: PRICING_COMMENT_LINE
        }).map((line) => line.slice(0, line.lastIndexOf(':')))
    );
    return [...files].filter((file) => !RETIRED_PRICING_ALLOWED.some((re) => re.test(file))).sort();
}

const retiredPricingRule: WebContractRule = {
    id: 'retired-pricing-urls',
    origin: 'apps/web/test/static-guards/retired-pricing-urls.guard.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        const candidates = pricingCandidates(tree);
        for (const path of RETIRED_PRICING_PATHS) {
            for (const file of pricingOffenders(tree, path, candidates)) {
                out.push(
                    `${file}: names ${path}, a URL that 301s. Read the path from ` +
                        'PRICING_PAGE_PATH_BY_AUDIENCE (apps/web) or spell the new one'
                );
            }
        }
        // Actually searches the repo: a known-present path is found.
        const present = linesNaming({
            tree,
            files: candidates,
            needle: 'planes/anfitriones/precios',
            commentLine: PRICING_COMMENT_LINE
        });
        if (present.length === 0)
            out.push('the scan found no file naming planes/anfitriones/precios');
        return out;
    }
};

/** The retired-URL rules. */
export const RETIRED_URL_RULES: readonly WebContractRule[] = [
    supersededPublishRule,
    removedBillingRule,
    retiredPricingRule
];
