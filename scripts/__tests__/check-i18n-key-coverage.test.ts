/**
 * Unit tests for the i18n key-coverage guard (HOS-619).
 *
 * These pin the guard's PREDICATE, not the repository's current state: each one
 * builds a throwaway tree with its own locale files and asserts the verdict.
 * The repo-wide run is the CI step; this is what stops the predicate from
 * silently becoming unable to fail.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    blankComments,
    collectEntityKeys,
    extractReferences,
    hasSiblingFallback,
    prune,
    REPO_ROOT,
    readNamespaceRegistry,
    readReferenceLocale,
    resolvesToATranslation,
    run
} from '../check-i18n-key-coverage.js';

const dirs: string[] = [];

afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/**
 * Builds a throwaway repo with an `es` locale and some source files.
 *
 * @param params.locales - Namespace name to its JSON object.
 * @param params.sources - Repo-relative source path to its contents.
 * @param params.inventory - Optional frozen inventory entries.
 * @param params.registeredAs - Locale file name to the namespace it is registered under, when they differ.
 * @param params.listPageComposes - Pass false to simulate EntityListPage dropping the template.
 * @returns The absolute root of the throwaway repo.
 */
function makeRepo({
    locales,
    sources,
    inventory,
    registeredAs,
    listPageComposes
}: {
    locales: Record<string, unknown>;
    sources: Record<string, string>;
    inventory?: Array<{ file: string; key: string }>;
    registeredAs?: Record<string, string>;
    listPageComposes?: boolean;
}): string {
    const root = mkdtempSync(join(tmpdir(), 'i18n-guard-'));
    dirs.push(root);

    const localeDir = join(root, 'packages/i18n/src/locales/es');
    mkdirSync(localeDir, { recursive: true });
    for (const [ns, body] of Object.entries(locales)) {
        writeFileSync(join(localeDir, `${ns}.json`), JSON.stringify(body), 'utf8');
    }

    // `t()` resolves the REGISTERED name, so the guard reads it from here.
    const files = Object.keys(locales);
    writeFileSync(
        join(root, 'packages/i18n/src/config.shared.ts'),
        [
            ...files.map((f, i) => `import ns${i}Es from './locales/es/${f}.json';`),
            'export const raw = { es: {',
            ...files.map((f, i) => `    '${registeredAs?.[f] ?? f}': ns${i}Es,`),
            '} };'
        ].join('\n'),
        'utf8'
    );

    // The guard walks three roots; all must exist even when empty.
    for (const dir of ['apps/web/src', 'apps/admin/src', 'packages']) {
        mkdirSync(join(root, dir), { recursive: true });
    }
    for (const [rel, contents] of Object.entries(sources)) {
        const full = join(root, rel);
        mkdirSync(join(full, '..'), { recursive: true });
        writeFileSync(full, contents, 'utf8');
    }

    // Check 3 reads this file to confirm its template still exists; without it
    // every check-3 test would pass for the wrong reason.
    const listPage = join(root, 'apps/admin/src/components/entity-list/EntityListPage.tsx');
    mkdirSync(join(listPage, '..'), { recursive: true });
    writeFileSync(
        listPage,
        listPageComposes === false
            ? 'const label = t(config.labelKey);'
            : 'const label = t(`admin-entities.entities.${config.entityKey}.plural`);',
        'utf8'
    );

    mkdirSync(join(root, 'scripts'), { recursive: true });
    writeFileSync(
        join(root, 'scripts/i18n-fallback-inventory.json'),
        `${JSON.stringify({ entries: inventory ?? [] }, null, 4)}\n`,
        'utf8'
    );
    return root;
}

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

describe('resolvesToATranslation', () => {
    it('accepts a key present verbatim', () => {
        const known = new Set(['nav.signIn']);
        expect(resolvesToATranslation({ key: 'nav.signIn', known })).toBe(true);
    });

    it('accepts a plural base key when both CLDR variants exist', () => {
        const known = new Set(['social.audiences.results_one', 'social.audiences.results_other']);
        expect(resolvesToATranslation({ key: 'social.audiences.results', known })).toBe(true);
    });

    it('rejects a plural base key when only one variant exists', () => {
        const known = new Set(['social.audiences.results_one']);
        expect(resolvesToATranslation({ key: 'social.audiences.results', known })).toBe(false);
    });

    it('rejects a key that is absent', () => {
        expect(resolvesToATranslation({ key: 'nav.signIn', known: new Set() })).toBe(false);
    });
});

describe('blankComments', () => {
    it('blanks a block comment while preserving line count', () => {
        const source = "/**\n * t('nav.signIn')\n */\nconst x = 1;";
        const out = blankComments(source);
        expect(out).not.toContain('nav.signIn');
        expect(out.split('\n')).toHaveLength(source.split('\n').length);
    });

    it('blanks a line comment but keeps a URL intact', () => {
        const out = blankComments("const url = 'https://x.test/a'; // t('nav.signIn')");
        expect(out).toContain('https://x.test/a');
        expect(out).not.toContain('nav.signIn');
    });
});

describe('extractReferences', () => {
    const namespaces = new Set(['nav']);

    /** Writes one source file into a throwaway dir and extracts from it. */
    function refsOf(contents: string) {
        const root = mkdtempSync(join(tmpdir(), 'i18n-refs-'));
        dirs.push(root);
        const file = join(root, 'Sample.tsx');
        writeFileSync(file, contents, 'utf8');
        return extractReferences({ file, namespaces });
    }

    it('finds a plain call and reports no fallback', () => {
        const refs = refsOf("const a = t('nav.signIn');");
        expect(refs).toHaveLength(1);
        expect(refs[0]?.key).toBe('nav.signIn');
        expect(refs[0]?.hasFallback).toBe(false);
    });

    it('flags the second argument as a fallback', () => {
        const refs = refsOf("const a = t('nav.signIn', 'Iniciar sesión');");
        expect(refs[0]?.hasFallback).toBe(true);
    });

    it('finds a call split across lines and reports the right line', () => {
        const refs = refsOf(
            "const a = 1;\nconst b = t(\n    'nav.signIn',\n    'Iniciar sesión'\n);"
        );
        expect(refs).toHaveLength(1);
        expect(refs[0]?.hasFallback).toBe(true);
        expect(refs[0]?.line).toBe(2);
    });

    it('finds a key hidden behind an as-TranslationKey cast', () => {
        const refs = refsOf("const a = t('nav.signIn' as TranslationKey);");
        expect(refs.map((r) => r.key)).toEqual(['nav.signIn']);
    });

    it('does not count a tPlural cast twice', () => {
        const refs = refsOf("const a = tPlural('nav.signIn' as TranslationKey, n);");
        expect(refs).toHaveLength(1);
        expect(refs[0]?.hasFallback).toBe(false);
    });

    it('treats a tPlural count as a count, never as a fallback', () => {
        const refs = refsOf("const a = tPlural('nav.signIn', total, { count: total });");
        expect(refs[0]?.hasFallback).toBe(false);
    });

    it('ignores a first segment that is not a locale namespace', () => {
        expect(refsOf("const a = t('router.push.now');")).toHaveLength(0);
    });

    it('ignores a key that only appears inside a comment', () => {
        expect(refsOf("// t('nav.signIn')\nconst a = 1;")).toHaveLength(0);
    });
});

describe('readReferenceLocale', () => {
    it('indexes namespaces and fully-qualified leaf keys', () => {
        const root = makeRepo({ locales: { nav: { auth: { signIn: 'Entrar' } } }, sources: {} });
        const index = readReferenceLocale({ i18nSrcDir: join(root, 'packages/i18n/src') });
        expect([...index.namespaces]).toEqual(['nav']);
        expect(index.keys.has('nav.auth.signIn')).toBe(true);
    });
});

describe('readNamespaceRegistry (HOS-3245)', () => {
    it('reads the real registry, where file and namespace names differ', () => {
        const registry = readNamespaceRegistry({
            i18nSrcDir: join(REPO_ROOT, 'packages/i18n/src')
        });
        expect(registry.get('destination')).toEqual(['destinations']);
        expect(registry.get('event')).toEqual(['events']);
        expect(registry.get('admin-entities')).toEqual(['admin-entities']);
    });

    it('finds every reference-locale file registered, so none is silently skipped', () => {
        const i18nSrcDir = join(REPO_ROOT, 'packages/i18n/src');
        const registry = readNamespaceRegistry({ i18nSrcDir });
        const files = readdirSync(join(i18nSrcDir, 'locales/es'))
            .filter((f) => f.endsWith('.json'))
            .map((f) => f.replace(/\.json$/, ''));
        expect(files.filter((f) => !registry.has(f))).toEqual([]);
    });

    it('throws when there is no registry instead of passing blind', () => {
        const root = makeRepo({ locales: { nav: { a: 'x' } }, sources: {} });
        rmSync(join(root, 'packages/i18n/src/config.shared.ts'));
        expect(() => run(root)).toThrow(/no namespace registration/);
    });
});

// ---------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------

describe('namespaces registered under another name (HOS-3245)', () => {
    const base = {
        locales: { destination: { title: 'Destinos' } },
        registeredAs: { destination: 'destinations' }
    };

    it('passes a key that exists under the registered name', () => {
        const sources = { 'apps/web/src/A.tsx': "t('destinations.title');" };
        expect(run(makeRepo({ ...base, sources }))).toBe(0);
    });

    it('fails a missing key under the registered name', () => {
        const sources = { 'apps/web/src/A.tsx': "t('destinations.tagline');" };
        expect(run(makeRepo({ ...base, sources }))).toBe(1);
    });

    it('fails a hardcoded fallback under the registered name', () => {
        const sources = { 'apps/web/src/A.tsx': "t('destinations.tagline', 'Explorá');" };
        expect(run(makeRepo({ ...base, sources }))).toBe(1);
    });

    it('fails a key written with the file name, which resolves to nothing at runtime', () => {
        const sources = { 'apps/web/src/A.tsx': "t('destination.title');" };
        expect(run(makeRepo({ ...base, sources }))).toBe(1);
    });
});

describe('check 1 — every referenced key resolves', () => {
    it('passes when the key exists', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/A.tsx': "t('nav.signIn');" }
        });
        expect(run(root)).toBe(0);
    });

    it('fails when the key exists in no locale', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/A.tsx': "t('nav.signOut');" }
        });
        expect(run(root)).toBe(1);
    });

    it('fails when the key is hidden behind a cast', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/admin/src/A.tsx': "t('nav.signOut' as TranslationKey);" }
        });
        expect(run(root)).toBe(1);
    });

    it('passes a tPlural base key backed by its CLDR variants', () => {
        const root = makeRepo({
            locales: { nav: { results_one: 'uno', results_other: 'varios' } },
            sources: { 'apps/admin/src/A.tsx': "tPlural('nav.results' as TranslationKey, n);" }
        });
        expect(run(root)).toBe(0);
    });
});

describe('check 2 — the fallback inventory only shrinks', () => {
    it('passes when an absent key with a fallback is already listed', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/A.tsx': "t('nav.signOut', 'Salir');" },
            inventory: [{ file: 'apps/web/src/A.tsx', key: 'nav.signOut' }]
        });
        expect(run(root)).toBe(0);
    });

    it('fails on a fallback site that is not listed', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/A.tsx': "t('nav.signOut', 'Salir');" }
        });
        expect(run(root)).toBe(1);
    });

    it('fails on a listed site that no longer exists, so the list cannot rot', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/A.tsx': "t('nav.signIn');" },
            inventory: [{ file: 'apps/web/src/A.tsx', key: 'nav.signOut' }]
        });
        expect(run(root)).toBe(1);
    });

    it('fails when the same key moves to a file the inventory does not name', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/B.tsx': "t('nav.signOut', 'Salir');" },
            inventory: [{ file: 'apps/web/src/A.tsx', key: 'nav.signOut' }]
        });
        expect(run(root)).toBe(1);
    });
});

describe('prune', () => {
    it('drops dead entries and never invents one', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/A.tsx': "t('nav.signOut', 'Salir');t('nav.other', 'Otro');" },
            inventory: [
                { file: 'apps/web/src/A.tsx', key: 'nav.signOut' },
                { file: 'apps/web/src/A.tsx', key: 'nav.gone' }
            ]
        });
        expect(prune(root)).toBe(0);
        const after = JSON.parse(
            readFileSync(join(root, 'scripts/i18n-fallback-inventory.json'), 'utf8')
        ) as { entries: Array<{ key: string }> };
        // `nav.gone` is dropped; the live-but-unlisted `nav.other` is NOT added,
        // which is what stops prune from being a way to silence a violation.
        expect(after.entries.map((e) => e.key)).toEqual(['nav.signOut']);
        expect(run(root)).toBe(1);
    });
});

describe('check 3 — every admin entity has a label to render', () => {
    /** Locale content with both labels present for `partner`. */
    const withPartner = {
        'admin-entities': { entities: { partner: { singular: 'Aliado', plural: 'Aliados' } } }
    };

    it('passes when both labels exist', () => {
        const root = makeRepo({
            locales: withPartner,
            sources: { 'apps/admin/src/features/partners/config.ts': "entityKey: 'partner'," }
        });
        expect(run(root)).toBe(0);
    });

    it('fails when the plural label is absent', () => {
        const root = makeRepo({
            locales: { 'admin-entities': { entities: { partner: { singular: 'Aliado' } } } },
            sources: { 'apps/admin/src/features/partners/config.ts': "entityKey: 'partner'," }
        });
        expect(run(root)).toBe(1);
    });

    it('fails when the entity has no entry at all', () => {
        const root = makeRepo({
            locales: { 'admin-entities': { entities: { tag: { singular: 'E', plural: 'Es' } } } },
            sources: { 'apps/admin/src/features/partners/config.ts': "entityKey: 'partner'," }
        });
        expect(run(root)).toBe(1);
    });

    it('fails when EntityListPage stops composing the key, so the rule cannot go vacuous', () => {
        const root = makeRepo({
            locales: withPartner,
            sources: { 'apps/admin/src/features/partners/config.ts': "entityKey: 'partner'," },
            listPageComposes: false
        });
        expect(run(root)).toBe(1);
    });

    it('ignores an entityKey that only a test file declares', () => {
        const root = makeRepo({
            locales: { 'admin-entities': { entities: {} } },
            sources: {
                'apps/admin/src/features/listing/x.test.tsx': "entityKey: 'testListing',"
            }
        });
        expect(run(root)).toBe(0);
    });

    it('ignores an entityKey declared outside the admin app', () => {
        const root = makeRepo({
            locales: { 'admin-entities': { entities: {} } },
            sources: { 'apps/web/src/x.ts': "entityKey: 'partner'," }
        });
        expect(run(root)).toBe(0);
    });
});

describe('collectEntityKeys', () => {
    it('does not read an entityKey out of a comment', () => {
        const root = makeRepo({
            locales: { 'admin-entities': { entities: {} } },
            sources: { 'apps/admin/src/a.ts': "// entityKey: 'partner'\nconst a = 1;" }
        });
        expect(run(root)).toBe(0);
        expect(collectEntityKeys([join(root, 'apps/admin/src/a.ts')]).size).toBe(0);
    });
});

describe('keys handed to t() through a variable (HOS-616 pair shape)', () => {
    it('catches a key property with no sibling fallback', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/A.tsx': "const a = { labelKey: 'nav.signOut' };" }
        });
        expect(run(root)).toBe(1);
    });

    it('routes a key property WITH a sibling fallback to the inventory instead', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: {
                'apps/web/src/A.tsx': "const a = { titleKey: 'nav.signOut', titleFb: 'Salir' };"
            },
            inventory: [{ file: 'apps/web/src/A.tsx', key: 'nav.signOut' }]
        });
        expect(run(root)).toBe(0);
    });

    it('ignores accessorKey, which is a row path and not a translation key', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/A.tsx': "const c = { accessorKey: 'nav.signOut' };" }
        });
        expect(run(root)).toBe(0);
    });

    it('ignores the bare `key` property, too generic to read as a translation key', () => {
        const root = makeRepo({
            locales: { nav: { signIn: 'Entrar' } },
            sources: { 'apps/web/src/A.tsx': "const c = { key: 'nav.signOut' };" }
        });
        expect(run(root)).toBe(0);
    });
});

describe('hasSiblingFallback', () => {
    it('sees a fallback declared beside the key', () => {
        const source = "{ titleKey: 'a.b', titleFb: 'Hola' }";
        expect(hasSiblingFallback({ source, index: source.indexOf('titleKey') })).toBe(true);
    });

    it('accepts the longer Fallback spelling', () => {
        const source = "{ titleKey: 'a.b', titleFallback: 'Hola' }";
        expect(hasSiblingFallback({ source, index: source.indexOf('titleKey') })).toBe(true);
    });

    it('does not credit a fallback that belongs to the NEXT object', () => {
        const source = "{ titleKey: 'a.b' }, { titleKey: 'c.d', titleFb: 'Hola' }";
        expect(hasSiblingFallback({ source, index: source.indexOf('titleKey') })).toBe(false);
    });

    it('reports none when the object declares no fallback at all', () => {
        const source = "{ titleKey: 'a.b', to: '/x' }";
        expect(hasSiblingFallback({ source, index: source.indexOf('titleKey') })).toBe(false);
    });
});
