/**
 * @file internal-links-same-locale.guard.test.ts
 * @description No internal link is written with a hardcoded locale (HOS-3171).
 *
 * Owner rule (2026-12-19): an internal link always points to the SAME locale as
 * the page it is on; the language changes only through the language selector and
 * the hreflang/alternate tags. A string literal such as `'/es/alojamientos/'` or
 * `'https://hospeda.com.ar/es/x'` in `apps/web/src` sends every en/pt reader to
 * Spanish, so it must be built with the page locale instead (`buildUrl`).
 *
 * What it matches: a string literal (quote or backtick) whose value STARTS with
 * `/es`, `/en` or `/pt` (optionally behind the hospeda.com.ar origin), followed
 * by `/`, `?`, `#` or the closing quote. Anchored at the start of the literal on
 * purpose: `/eventos/en/colon/` ("events IN Colón") is not a locale and must not
 * trip it. Comment-only lines are ignored (JSDoc examples are prose).
 *
 * What it does NOT see: a locale assembled at runtime from a variable that is
 * not the page locale (`buildUrl({ locale: 'es', ... })`), and links inside
 * stored content — those are rewritten at render time by `localizeInternalHref`
 * (see `test/lib/localize-internal-href.test.ts`).
 *
 * The allowlist holds the places where a fixed locale is the point, each with
 * its reason; where possible it pins the exact line, not the whole file. Adding to it needs the same: a reason that is not "it was there".
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_DIR = join(__dirname, '../../src');
const LOCALES_DIR = join(__dirname, '../../../../packages/i18n/src/locales');

/** Hardcoded-locale internal path at the START of a string literal. */
const HARDCODED_LOCALE_LITERAL =
    /(["'`])(?:https?:\/\/(?:www\.|staging\.)?hospeda\.com\.ar)?\/(?:es|en|pt)(?=[/?#"'`])/;

/** Hardcoded-locale internal path inside an i18n message value. */
const HARDCODED_LOCALE_IN_MESSAGE = /(?:hospeda\.com\.ar|["(=\s'\\])\/(?:es|en|pt)(?=[/?#"')\\])/;

/**
 * One allowed spot for a fixed locale. `path` is relative to the scanned root
 * (exact file). Without `line`, the whole file is allowed; with `line`, only a
 * line whose trimmed text is exactly `line` is, so a new hardcoded link in the
 * same file still fails.
 */
interface AllowlistEntry {
    readonly path: string;
    readonly line?: string;
    readonly reason: string;
}

/** The presentation pages' CTA: owner decision pending (HOS-3171 open question). */
const PRESENTATION_CTA_REASON =
    'Owner-approved verbatim pitch page (HOS-978): the CTA href is also printed as text for PDF export. Open question in HOS-3171; behaviour unchanged until the owner decides.';

/** Spots under `apps/web/src` where a fixed locale is intended. */
const SRC_ALLOWLIST: readonly AllowlistEntry[] = [
    {
        path: 'pages/index.astro',
        reason: 'The bare `/` redirects to the default locale; there is no page locale yet.'
    },
    {
        path: 'lib/seo/sitemap-xml.ts',
        reason: 'Sitemap builder: enumerates every locale prefix to emit the alternates.'
    },
    {
        path: 'lib/attribution/presentation-links.ts',
        reason: '`/go/<slug>/` short links have no locale; presentations are Spanish by design (HOS-978).'
    },
    ...(
        [
            ['proveedores', "const ctaHref = 'https://hospeda.com.ar/es/sumate/proveedor';"],
            [
                'comer-y-salir',
                "const ctaHref = 'https://hospeda.com.ar/es/planes/comer-y-salir/precios/';"
            ],
            ['alojamientos', "const ctaHref = 'https://hospeda.com.ar/es/publicar';"],
            ['aliados', "const ctaHref = 'https://hospeda.com.ar/es/sumate/partner';"],
            ['editores', "const ctaHref = 'https://hospeda.com.ar/es/colaborar/editores';"],
            [
                'experiencias',
                "const ctaHref = 'https://hospeda.com.ar/es/planes/experiencias/precios/';"
            ]
        ] as const
    ).map(([page, line]) => ({
        path: `pages/[lang]/presentacion/${page}/index.astro`,
        line,
        reason: PRESENTATION_CTA_REASON
    }))
];

/** Locale files (relative to `packages/i18n/src/locales`) where a fixed locale is intended. */
const LOCALES_ALLOWLIST: readonly AllowlistEntry[] = [
    {
        path: 'es/admin-qr-codes.json',
        reason: 'Admin input placeholder (example text), never rendered as a link on the web.'
    },
    {
        path: 'en/admin-qr-codes.json',
        reason: 'Admin input placeholder (example text), never rendered as a link on the web.'
    },
    {
        path: 'pt/admin-qr-codes.json',
        reason: 'Admin input placeholder (example text), never rendered as a link on the web.'
    }
];

/** Lists every file under `dir` whose name matches `include`, test files excluded. */
function listFiles({
    dir,
    include
}: {
    readonly dir: string;
    readonly include: RegExp;
}): readonly string[] {
    return readdirSync(dir).flatMap((entry) => {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            return entry === '__tests__' ? [] : listFiles({ dir: full, include });
        }
        if (/\.(test|spec)\.tsx?$/.test(entry)) return [];
        return include.test(entry) ? [full] : [];
    });
}

/** True for a line that is only a comment (`//`, `/*`, ` *`). */
function isCommentLine({ line }: { readonly line: string }): boolean {
    const trimmed = line.trim();
    return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

/** `file:line` for every non-comment line of `files` that matches `pattern`. */
function findOffenders({
    files,
    root,
    pattern,
    allowlist
}: {
    readonly files: readonly string[];
    readonly root: string;
    readonly pattern: RegExp;
    readonly allowlist: readonly AllowlistEntry[];
}): readonly string[] {
    return files.flatMap((file) => {
        const rel = relative(root, file);
        const entries = allowlist.filter(({ path }) => rel === path);
        if (entries.some(({ line }) => line === undefined)) return [];
        const allowedLines = new Set(entries.map(({ line }) => line));
        return readFileSync(file, 'utf-8')
            .split('\n')
            .flatMap((line, index) =>
                pattern.test(line) && !isCommentLine({ line }) && !allowedLines.has(line.trim())
                    ? [`${rel}:${index + 1}`]
                    : []
            );
    });
}

/** Allowlist entries whose file, or whose exact line, no longer exists. */
function staleEntries({
    root,
    allowlist
}: {
    readonly root: string;
    readonly allowlist: readonly AllowlistEntry[];
}): readonly AllowlistEntry[] {
    return allowlist.filter(({ path, line }) => {
        let source: string;
        try {
            source = readFileSync(join(root, path), 'utf-8');
        } catch {
            return true;
        }
        return line !== undefined && !source.split('\n').some((row) => row.trim() === line);
    });
}

describe('internal links keep the page locale (HOS-3171)', () => {
    it('the literal pattern matches hardcoded-locale hrefs and nothing locale-shaped', () => {
        // Arrange
        const offending = [
            `href="/es/alojamientos/"`,
            `href='/pt'`,
            `const u = \`/en/destinos/\${slug}/\`;`,
            `const cta = 'https://hospeda.com.ar/es/publicar';`,
            `const s = "https://staging.hospeda.com.ar/pt/?q=1";`,
            `href="/es#top"`
        ];
        const clean = [
            `buildUrl({ locale, path: \`eventos/en/\${slug}\` })`,
            `\`/\${locale}/alojamientos/\``,
            `href="/espacios/"`,
            `href="/enlaces/"`,
            `href="https://example.com/es/x"`,
            `href="/api/v1/public/es/"`
        ];

        // Act
        const missed = offending.filter((line) => !HARDCODED_LOCALE_LITERAL.test(line));
        const flagged = clean.filter((line) => HARDCODED_LOCALE_LITERAL.test(line));

        // Assert
        expect(missed).toEqual([]);
        expect(flagged).toEqual([]);
    });

    it('no source file under apps/web/src writes an internal link with a hardcoded locale', () => {
        // Arrange
        const files = listFiles({ dir: SRC_DIR, include: /\.(tsx?|astro|mjs|js)$/ });

        // Act
        const offenders = findOffenders({
            files,
            root: SRC_DIR,
            pattern: HARDCODED_LOCALE_LITERAL,
            allowlist: SRC_ALLOWLIST
        });

        // Assert
        expect(files.length).toBeGreaterThan(100);
        expect(offenders).toEqual([]);
    });

    it('no i18n message value carries an internal link with a hardcoded locale', () => {
        // Arrange
        const files = listFiles({ dir: LOCALES_DIR, include: /\.json$/ });

        // Act
        const offenders = findOffenders({
            files,
            root: LOCALES_DIR,
            pattern: HARDCODED_LOCALE_IN_MESSAGE,
            allowlist: LOCALES_ALLOWLIST
        });

        // Assert
        expect(files.length).toBeGreaterThan(30);
        expect(offenders).toEqual([]);
    });

    it('every allowlist entry still matches a file and, if pinned, its exact line', () => {
        // Arrange
        const roots = [
            { root: SRC_DIR, allowlist: SRC_ALLOWLIST },
            { root: LOCALES_DIR, allowlist: LOCALES_ALLOWLIST }
        ];

        // Act
        const stale = roots.flatMap(({ root, allowlist }) => staleEntries({ root, allowlist }));

        // Assert
        expect(stale).toEqual([]);
    });
});
