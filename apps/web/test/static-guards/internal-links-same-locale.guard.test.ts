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
 * its reason. Adding to it needs the same: a reason that is not "it was there".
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
 * Files (relative to `apps/web/src`) where a fixed locale is intended.
 * Prefix match on the path.
 */
const SRC_ALLOWLIST: readonly { readonly path: string; readonly reason: string }[] = [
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
    {
        path: 'pages/[lang]/presentacion/',
        reason: 'Owner-approved verbatim pitch pages (HOS-978): the CTA href is also printed as text for PDF export. Open question in HOS-3171 report.'
    }
];

/** Locale files (relative to `packages/i18n/src/locales`) where a fixed locale is intended. */
const LOCALES_ALLOWLIST: readonly { readonly path: string; readonly reason: string }[] = [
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
    readonly allowlist: readonly { readonly path: string }[];
}): readonly string[] {
    return files.flatMap((file) => {
        const rel = relative(root, file);
        if (allowlist.some(({ path }) => rel.startsWith(path))) return [];
        return readFileSync(file, 'utf-8')
            .split('\n')
            .flatMap((line, index) =>
                pattern.test(line) && !isCommentLine({ line }) ? [`${rel}:${index + 1}`] : []
            );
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

    it('every allowlisted path still exists (a stale entry hides nothing and must go)', () => {
        // Arrange
        const srcFiles = listFiles({ dir: SRC_DIR, include: /\.(tsx?|astro|mjs|js)$/ }).map(
            (file) => relative(SRC_DIR, file)
        );
        const localeFiles = listFiles({ dir: LOCALES_DIR, include: /\.json$/ }).map((file) =>
            relative(LOCALES_DIR, file)
        );

        // Act
        const staleSrc = SRC_ALLOWLIST.filter(
            ({ path }) => !srcFiles.some((file) => file.startsWith(path))
        );
        const staleLocales = LOCALES_ALLOWLIST.filter(
            ({ path }) => !localeFiles.some((file) => file.startsWith(path))
        );

        // Assert
        expect(staleSrc).toEqual([]);
        expect(staleLocales).toEqual([]);
    });
});
