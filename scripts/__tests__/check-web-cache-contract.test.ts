/**
 * @fileoverview `check:web-cache-contract` (HOS-2808 T-7.3): the real tree passes, every rule
 * fails on one overlaid defect, the directory scans fail when their directory is absent or
 * emptied, and the in-file detector cases of the deleted vitest originals still hold.
 */
import { describe, expect, it } from 'vitest';
import { run, WEB_CACHE_CONTRACT_RULES } from '../check-web-cache-contract.js';
import { createSourceTree } from '../package-scanners/core.js';
import {
    collectLibClosure,
    declaredClassOf,
    extractCacheCallArguments,
    findCapReads,
    findServerSideReads,
    PHOTO_EDITOR_PAGES
} from '../web-source-contracts/rules-cache.js';
import {
    findPersonalizedFetches,
    findSessionReads,
    isGuardedPage
} from '../web-source-contracts/rules-cache-session.js';
import {
    emptied,
    type OverlayEdit,
    overlay,
    REPO_ROOT,
    readReal,
    SHARED_CACHE
} from './helpers/package-scanners-overlay.js';

const SRC = 'apps/web/src';
const PAGES = `${SRC}/pages`;
const PLANT = 'zz-planted-fixture';

/** The violations of one rule over an overlay. */
function violationsOf(id: string, edits: readonly OverlayEdit[]): readonly string[] {
    const rule = WEB_CACHE_CONTRACT_RULES.find((candidate) => candidate.id === id);
    if (rule === undefined) throw new Error(`no rule ${id}`);
    return (
        run({ rules: [rule], overrides: overlay(edits), cache: SHARED_CACHE }).results[0]
            ?.violations ?? []
    );
}

const sub = (path: string, from: string, to: string): OverlayEdit => ({ path, from, to });

/** rule id → the edits that must make it fail. */
const MUTATIONS: Readonly<Record<string, readonly OverlayEdit[]>> = {
    'cacheable-pages-are-session-blind': [
        sub(
            `${PAGES}/[lang]/alojamientos/index.astro`,
            '---',
            '---\nconst viewer = Astro.locals.user;'
        )
    ],
    'server-components-are-session-blind': [
        {
            path: `${SRC}/components/${PLANT}.astro`,
            add: '---\nconst { user } = Astro.locals;\n---'
        }
    ],
    'photo-editor-pages-are-session-blind': [
        sub(
            `${PAGES}/${PHOTO_EDITOR_PAGES[0]}`,
            '---',
            '---\nconst allowance = await getListingPhotoAllowance({ id });'
        )
    ],
    'venue-whatsapp-session-blind': [
        sub(
            `${SRC}/hooks/use-listing-whatsapp.ts`,
            'protectedVenuesApi.getWhatsApp',
            'x.getWhatsApp'
        )
    ],
    'cache-class-matches-tag': [
        {
            path: `${PAGES}/${PLANT}.ts`,
            add: "applyCacheHeaders({ cacheClass: 'home', tags: [] });"
        }
    ]
};

describe('check:web-cache-contract over the real tree', () => {
    it('passes', () => {
        const { exitCode, results, output } = run({ cache: SHARED_CACHE });
        expect(results.filter((result) => result.violations.length > 0)).toEqual([]);
        expect(exitCode).toBe(0);
        expect(output).toContain(`OK: ${WEB_CACHE_CONTRACT_RULES.length} rule(s) passed.`);
    });

    it('carries unique ids, each origin an apps/web test path', () => {
        const ids = WEB_CACHE_CONTRACT_RULES.map((rule) => rule.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { origin } of WEB_CACHE_CONTRACT_RULES)
            expect(origin).toMatch(/^apps\/web\/test\//);
    });

    it('reports a rule that throws as a violation', () => {
        const thrower = {
            id: 'thrower',
            origin: 'apps/web/test/x.test.ts',
            check: () => {
                throw new Error('boom');
            }
        };
        const { exitCode, output } = run({ rules: [thrower], cache: SHARED_CACHE });
        expect(exitCode).toBe(1);
        expect(output).toContain('the rule threw: boom');
    });
});

describe('one failing fixture per rule', () => {
    it('covers every rule', () => {
        expect(Object.keys(MUTATIONS).sort()).toEqual(
            WEB_CACHE_CONTRACT_RULES.map((rule) => rule.id).sort()
        );
    });

    it.each(Object.entries(MUTATIONS))('%s fails on its defect', (id, edits) => {
        const violations = violationsOf(id, edits);
        expect(violations.length).toBeGreaterThan(0);
        expect(violations.join('\n')).not.toMatch(/^the rule threw/m);
    });
});

describe.each([
    ['cacheable-pages-are-session-blind', PAGES],
    ['server-components-are-session-blind', `${SRC}/components`],
    ['cache-class-matches-tag', PAGES]
])('%s over %s', (id, dir) => {
    it('fails when the directory is absent', () => {
        expect(violationsOf(id, [{ path: dir, remove: true }]).length).toBeGreaterThan(0);
    });

    it('fails when the directory is emptied', () => {
        expect(violationsOf(id, emptied(dir)).length).toBeGreaterThan(0);
    });
});

describe('cacheable-pages-are-session-blind: ported cases', () => {
    it('flags a direct, an aliased and a destructured read, not a property cast', () => {
        expect(findSessionReads('const isAuthenticated = Boolean(Astro.locals.user);')).toEqual([
            'Astro.locals.user'
        ]);
        expect(
            findSessionReads('const locals = Astro.locals as { user?: { id: string } | null };')
        ).toContain('aliased Astro.locals');
        expect(findSessionReads('const locale = Astro.locals.locale as SupportedLocale;')).toEqual(
            []
        );
        expect(findSessionReads('const { user, locale } = Astro.locals;')).toContain(
            'destructured user from Astro.locals'
        );
    });

    it('flags an SSR bookmark check and a forwarded cookie, passes a locale-only page', () => {
        expect(
            findPersonalizedFetches('const r = await userBookmarksApi.checkBulk({ entityIds });')
        ).toContain('SSR userBookmarksApi check');
        expect(
            findPersonalizedFetches("const cookieHeader = Astro.request.headers.get('cookie');")
        ).toContain('cookieHeader forwarded from frontmatter');
        const clean = 'const locale = Astro.locals.locale;\nconst url = Astro.url;';
        expect(findSessionReads(clean)).toEqual([]);
        expect(findPersonalizedFetches(clean)).toEqual([]);
    });

    it('does not read prose as code, and keeps URLs out of the comment stripper', () => {
        const documented =
            '/**\n * On Cloudflare-cached pages `Astro.locals.user` is always null.\n */\nconst locale = Astro.locals.locale;';
        expect(findSessionReads(documented)).toEqual([]);
        expect(
            findSessionReads('// harmless, honest\nconst viewer = Astro.locals.user;')
        ).toContain('Astro.locals.user');
        expect(
            findSessionReads('<!-- on cached pages Astro.locals.user is null -->\n<div />')
        ).toEqual([]);
        const withUrl = "const href = 'https://hospeda.com.ar/x'; const v = Astro.locals.user;";
        expect(findSessionReads(withUrl)).toContain('Astro.locals.user');
    });

    it('reports the real page that would break if a guarded page regressed', () => {
        const source = readReal(`${PAGES}/[lang]/alojamientos/index.astro`);
        expect(isGuardedPage('[lang]/alojamientos/index.astro')).toBe(true);
        expect(findSessionReads(source)).toEqual([]);
        expect(findSessionReads(`${source}\nconst viewer = Astro.locals.user;`)).toContain(
            'Astro.locals.user'
        );
    });

    it('fails when an exemption prefix widens to every page', () => {
        // An over-broad exemption empties the guarded set; the floor must catch it.
        const violations = violationsOf('cacheable-pages-are-session-blind', [
            {
                path: `${PAGES}/[lang]`,
                remove: true
            }
        ]);
        expect(violations.some((line) => /expected > 25|page not found/.test(line))).toBe(true);
    });
});

describe('photo-editor-pages-are-session-blind: ported cases', () => {
    it('walks the real SSR helper chain and never follows the island', () => {
        const tree = createSourceTree({ root: REPO_ROOT, cache: SHARED_CACHE });
        const names = [
            ...collectLibClosure(
                tree,
                PHOTO_EDITOR_PAGES.map((page) => `${PAGES}/${page}`)
            ).keys()
        ];
        expect(names).toContain(`${SRC}/lib/editor/resolve-editor-page.ts`);
        expect(names.some((name) => name.endsWith('PhotoSection.client.tsx'))).toBe(false);
    });

    it('flags an allowance call in a helper but not auth reads', () => {
        expect(findCapReads('await listingPhotoAllowanceApi.getAllowance({ id });')).toEqual([
            'the photo allowance'
        ]);
        expect(findCapReads("import { x } from '@/lib/api/listing-photo-api';")).toEqual([
            'the listing photo API client'
        ]);
        expect(
            findCapReads('const u = astro.locals.user; cookie = headers.get("cookie");')
        ).toEqual([]);
    });

    it.each([
        ['Astro.locals.user', 'const user = Astro.locals.user;', ['Astro.locals (session user)']],
        [
            'a forwarded cookie',
            'fetch(url, { headers: { cookie: cookieHeader } });',
            ['the request cookie']
        ],
        [
            'an allowance fetch',
            'const allowance = await getListingPhotoAllowance({ id });',
            ['the photo allowance']
        ],
        [
            'an effective set read',
            'const set = await resolveEffectiveSet({ userId });',
            ['the effective set']
        ],
        [
            'a prop carrying the cap',
            '<PhotoSection allowance={allowance} />',
            ['the photo allowance']
        ]
    ])('flags %s', (_label, source, expected) => {
        expect(findServerSideReads(source)).toEqual(expected);
    });

    it('ignores prose in comments', () => {
        const source =
            '/** its cap comes from `photo-allowance`, never Astro.locals */\n// session\n<!-- allowance -->';
        expect(findServerSideReads(source)).toEqual([]);
    });

    it('fails when a helper on the chain reads the cap', () => {
        const violations = violationsOf('photo-editor-pages-are-session-blind', [
            sub(
                `${SRC}/lib/editor/resolve-editor-page.ts`,
                'import',
                "import { listingPhotoApi } from './zz';\nimport"
            )
        ]);
        expect(violations.join('\n')).toContain('the listing photo API client');
    });
});

describe('venue-whatsapp-session-blind: branches', () => {
    it('fails when the wrapper mounts the island eagerly', () => {
        const violations = violationsOf('venue-whatsapp-session-blind', [
            sub(
                `${SRC}/components/venue/VenueWhatsAppContact.astro`,
                '            client:idle',
                '            client:load'
            )
        ]);
        expect(violations).toContain('the wrapper must mount <VenueWhatsAppButton client:idle');
    });

    it('fails when the contact block reads whatsapp off contactInfo', () => {
        const violations = violationsOf('venue-whatsapp-session-blind', [
            {
                path: `${SRC}/lib/listing-contact/listing-contact-block.ts`,
                from: 'export',
                to: 'const w = contactInfo?.whatsapp;\nexport'
            }
        ]);
        expect(violations).toContain('the contact block reads whatsapp off contactInfo');
    });
});

describe('cache-class-matches-tag: ported helpers and the reverse direction', () => {
    it('balances nested calls and reads the literal class', () => {
        const source =
            "applyCacheHeaders({ cacheClass: 'detail', tags: buildEntityCacheTags({ id }) }); x(1)";
        const [args] = extractCacheCallArguments(source);
        expect(args).toBe("{ cacheClass: 'detail', tags: buildEntityCacheTags({ id }) }");
        expect(declaredClassOf(args ?? '')).toBe('detail');
        expect(declaredClassOf('{ cacheClass: someVar }')).toBeNull();
    });

    it('fails when a tag is declared with the wrong class', () => {
        const violations = violationsOf('cache-class-matches-tag', [
            {
                path: `${PAGES}/${PLANT}.ts`,
                add: "applyCacheHeaders({ cacheClass: 'catalog', tags: [CACHE_TAG_PRICING] });"
            }
        ]);
        expect(violations.join('\n')).toContain('CACHE_TAG_PRICING pins "pricing"');
    });
});
