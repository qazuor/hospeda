/**
 * Compares the HTML of the plan pages at HEAD with the HTML they had at a base commit, for a
 * catalog that only sells common accommodation plans (HOS-55). It proves that a change to the
 * shared pricing sections is invisible until the complex and hotel plans are on sale.
 *
 * Usage, from the repository root with a clean tree:
 *
 *   node apps/web/scripts/compare-pricing-html.mjs <base-commit> <output-dir>
 *
 * It renders the real pages with a mocked catalog, opens no port and reads no environment file.
 * For the base it checks out the changed files of `apps/web/src` and `packages/i18n/src`, renders,
 * and puts HEAD back. Exit code 0 means every page is the same, 1 that one differs or failed.
 *
 * Not compared, because they name build assets or describe the rendering process: the content
 * hash of `/i18n/*.js`, the sprite hash and its symbol list, and the `prefix` counter and
 * `server-render-time` of each island.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const WEB = resolve(import.meta.dirname, '..');
const ROOT = resolve(WEB, '../..');
const SOURCES = ['apps/web/src', 'packages/i18n/src'];
const LANGS = ['es', 'en', 'pt'];
/** `families`: today's API. `older`: an API that does not send `family` yet. */
const CATALOGS = ['families', 'older'];
/** The hub plus the four pages that share the pricing sections (HOS-1637 removed a fifth one). */
const PAGES = {
    hub: '',
    anfitriones: 'anfitriones/precios/',
    turistas: 'turistas/precios/',
    'comer-y-salir': 'comer-y-salir/precios/',
    experiencias: 'experiencias/precios/'
};

const names = () =>
    CATALOGS.flatMap((catalog) =>
        Object.keys(PAGES).flatMap((page) =>
            LANGS.map((lang) => ({ catalog, page, lang, file: `${catalog}.${page}.${lang}.html` }))
        )
    );

/** Invented amounts and caps: the comparison only needs both sides to read the same ones. */
function mockCatalog({ vertical, catalog }) {
    let id = 0;
    const uuid = () => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`;
    const plan = (slug, order, entitlements, limits) => ({
        planId: uuid(),
        planVersionId: uuid(),
        slug,
        name: slug,
        description: slug,
        pricingOrder: order,
        rank: order,
        trialDays: 0,
        inheritsTouristVip: vertical === 'accommodation',
        entitlements,
        limits,
        billingOptions: [
            { id: uuid(), cycle: 'monthly', amount: order * 111_100, currency: 'ARS' },
            { id: uuid(), cycle: 'annual', amount: order * 1_111_000, currency: 'ARS' }
        ],
        ...(catalog === 'older' ? {} : { family: vertical === 'accommodation' ? 'SINGLE' : null })
    });
    const tiers = (prefix, limit, keys) =>
        ['basico', 'pro', 'premium'].map((tier, index) =>
            plan(`${prefix}-${tier}`, index + 1, keys.slice(0, index + 2), { [limit]: index + 1 })
        );
    const base = { vertical, floor: null, trialOffer: { trialDays: 9 } };
    switch (vertical) {
        case 'accommodation':
            return {
                ...base,
                plans: tiers('owner', 'max_accommodations', [
                    'publish_accommodations',
                    'view_basic_stats',
                    'can_embed_video',
                    'view_advanced_stats'
                ])
            };
        case 'tourist': {
            const { billingOptions, inheritsTouristVip, family, ...floor } = plan(
                'tourist-floor',
                0,
                ['save_favorites'],
                { max_favorites: 3 }
            );
            return {
                ...base,
                plans: [
                    plan('tourist-vip', 1, ['save_favorites', 'write_reviews', 'price_alerts'], {
                        max_favorites: 7
                    })
                ],
                floor
            };
        }
        case 'venue':
            return {
                ...base,
                plans: tiers('venue', 'max_venues', [
                    'publish_venue',
                    'edit_venue_info',
                    'respond_reviews'
                ])
            };
        default:
            return {
                ...base,
                plans: tiers('experience', 'max_experiences', [
                    'publish_experience',
                    'edit_experience_info',
                    'respond_reviews'
                ])
            };
    }
}

/** Render every page into `out`. Runs in its own process, so each side compiles from scratch. */
async function render({ out }) {
    process.chdir(WEB);
    const emptyDir = join(out, 'no-env');
    mkdirSync(emptyDir, { recursive: true });
    const settings = {
        PUBLIC_API_URL: 'http://localhost:3001',
        PUBLIC_SITE_URL: 'http://localhost:4321',
        HOSPEDA_API_URL: 'http://localhost:3001',
        HOSPEDA_SITE_URL: 'http://localhost:4321',
        HOSPEDA_ADMIN_URL: 'http://localhost:3000',
        HOSPEDA_REVALIDATION_SECRET: 'not-a-secret-only-long-enough-to-validate',
        ASTRO_TELEMETRY_DISABLED: '1'
    };
    for (const [key, value] of Object.entries(settings)) process.env[key] = value;

    const { resolve: find } = createRequire(join(WEB, 'package.json'));
    const load = (path) => import(pathToFileURL(path).href);
    const { getViteConfig } = await load(find('astro/config'));
    const { default: react } = await load(find('@astrojs/react'));
    const { createServer } = await load(createRequire(find('astro/config')).resolve('vite'));
    const config = await getViteConfig(
        {
            resolve: { alias: { '@': join(WEB, 'src') } },
            server: { middlewareMode: true, hmr: false, ws: false, watch: null },
            optimizeDeps: { noDiscovery: true, include: [] },
            appType: 'custom',
            logLevel: 'error'
        },
        {
            configFile: false,
            root: WEB,
            output: 'server',
            integrations: [react()],
            logLevel: 'error',
            devToolbar: { enabled: false },
            cacheDir: join(out, 'astro-cache'),
            vite: { envDir: emptyDir, cacheDir: join(out, 'vite-cache') }
        }
    )({ mode: 'development', command: 'serve' });
    const server = await createServer({ ...config, configFile: false });
    try {
        let catalog = CATALOGS[0];
        globalThis.fetch = async (input) => {
            const url = new URL(String(input?.url ?? input));
            const vertical = url.searchParams.get('vertical');
            return url.pathname.endsWith('/plan-catalog')
                ? Response.json({ success: true, data: mockCatalog({ vertical, catalog }) })
                : Response.json({ success: false }, { status: 404 });
        };
        const { experimental_AstroContainer: Container } =
            await server.ssrLoadModule('astro/container');
        const container = await Container.create();
        const { default: renderer } = await server.ssrLoadModule('@astrojs/react/server.js');
        container.addServerRenderer({ name: '@astrojs/react', renderer });
        container.addClientRenderer({
            name: '@astrojs/react',
            entrypoint: '@astrojs/react/client.js'
        });
        for (const { catalog: current, page, lang, file } of names()) {
            catalog = current;
            const loaded = await server.ssrLoadModule(
                `/src/pages/[lang]/planes/${PAGES[page]}index.astro`
            );
            const html = await container.renderToString(loaded.default, {
                partial: false,
                params: { lang },
                request: new Request(`http://localhost:4321/${lang}/planes/${PAGES[page]}`),
                locals: { locale: lang, cacheTags: new Set(), user: null }
            });
            // A page whose catalog failed renders its empty state: equal on both sides, and void.
            if (page !== 'hub' && !html.includes('data-pricing-card'))
                throw new Error(`${file} rendered no plan card`);
            writeFileSync(join(out, file), html);
        }
    } finally {
        await server.close();
    }
}

const normalize = (html) =>
    html
        .replace(/(\/i18n\/\w+\.\w+\.)[0-9a-f]{8}\.js/g, '$1HASH.js')
        .replace(/(\/icons\/sprite\.)[0-9a-f]{8}\.svg/g, '$1HASH.svg')
        .replace(/(__HOSPEDA_ICON_SPRITE_SYMBOLS__=)\[[^\]]*\]/g, '$1[]')
        .replace(/ prefix="r\d+"/g, '')
        .replace(/ server-render-time="[\d.]+"/g, '');

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const changed = ({ base, filter }) =>
    git(
        'diff',
        '--no-renames',
        '--name-only',
        `--diff-filter=${filter}`,
        base,
        'HEAD',
        '--',
        ...SOURCES
    )
        .split('\n')
        .filter(Boolean);

/** Render both sides and report the pages that differ. */
function compare({ base, out }) {
    if (git('status', '--porcelain', '--', ...SOURCES) !== '')
        throw new Error('Commit your changes first: the base is checked out over them.');
    const side = (name) => {
        const dir = join(out, name);
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        execFileSync(process.execPath, [SELF, '--render', dir], { cwd: ROOT, stdio: 'inherit' });
        return dir;
    };
    const head = side('head');
    const modified = changed({ base, filter: 'M' });
    const deleted = changed({ base, filter: 'D' });
    let before;
    try {
        if (modified.length + deleted.length > 0)
            git('checkout', base, '--', ...modified, ...deleted);
        before = side('base');
    } finally {
        if (modified.length > 0) git('checkout', 'HEAD', '--', ...modified);
        if (deleted.length > 0) git('rm', '-q', '-f', '--', ...deleted);
    }
    const all = names();
    const different = all.filter(
        ({ file }) =>
            normalize(readFileSync(join(before, file), 'utf8')) !==
            normalize(readFileSync(join(head, file), 'utf8'))
    );
    for (const { file } of different) console.log(`DIFFERENT ${file}`);
    console.log(
        `${all.length} pages compared with ${base}, ${different.length} different (${modified.length} source files swapped)`
    );
    return different.length === 0 ? 0 : 1;
}

const [first, second] = process.argv.slice(2);
if (first === undefined || second === undefined) {
    console.error('Usage: compare-pricing-html.mjs <base-commit> <output-dir>');
    process.exit(1);
}
if (first === '--render') {
    await render({ out: resolve(second) });
    process.exit(0);
}
process.exit(compare({ base: first, out: resolve(second) }));
