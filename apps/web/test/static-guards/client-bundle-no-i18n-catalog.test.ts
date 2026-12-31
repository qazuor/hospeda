// @vitest-environment node
/**
 * @file client-bundle-no-i18n-catalog.test.ts
 * @description No browser script may carry the i18n catalogues.
 *
 * Pages send the browser only the texts it needs. One value import from a module that also
 * imports the catalogues is enough to add the texts of the three languages (about 2.5 MB) to a
 * script every page loads, and nothing looks broken: it happened with the list of locales.
 *
 * It bundles for production, in memory, every island (each `*.client.tsx` and each component a
 * page hydrates with `client:*`) and every module a `<script>` of an `.astro` file imports, and
 * looks at which catalogue files survive. It does NOT see `sentry.client.config.ts`.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { collectIslandUsages, resolveSpecifier, WEB_SRC, walk } from '../helpers/i18n-client-graph';

const WEB = resolve(import.meta.dirname, '../..');
const PACKAGES = resolve(WEB, '../../packages');
const ENTRY = resolve(WEB, 'src/__client-bundle-probe__.ts');
const CATALOG = /packages\/i18n\/src\/locales\/.+\.json/;

/** Packages the web reads from source, as `astro.config.mjs` does. */
const SOURCE_PACKAGES = [
    'config',
    'db',
    'help',
    'i18n',
    'icons',
    'logger',
    'portal-routes',
    'schemas',
    'service-core',
    'utils'
];

interface Chunk {
    readonly type: 'chunk' | 'asset';
    readonly modules?: Readonly<Record<string, { readonly renderedLength: number }>>;
}

interface Vite {
    readonly build: (config: object) => Promise<{ readonly output: readonly Chunk[] }>;
}

/** The Vite that Astro uses: the web app does not declare one of its own. */
async function loadVite(): Promise<Vite> {
    const fromWeb = createRequire(resolve(WEB, 'package.json'));
    const fromAstro = createRequire(fromWeb.resolve('astro/package.json'));
    return import(/* @vite-ignore */ pathToFileURL(fromAstro.resolve('vite')).href);
}

/** Bundles a script for the browser and returns the modules that survive in it. */
async function bundledModules(code: string): Promise<readonly string[]> {
    const { build } = await loadVite();
    const { output } = await build({
        configFile: false,
        envFile: false,
        mode: 'production',
        root: WEB,
        logLevel: 'silent',
        resolve: {
            alias: {
                '@': resolve(WEB, 'src'),
                ...Object.fromEntries(
                    SOURCE_PACKAGES.map((name) => [`@repo/${name}`, resolve(PACKAGES, name, 'src')])
                )
            }
        },
        plugins: [
            {
                name: 'client-bundle-probe',
                enforce: 'pre',
                resolveId: (id: string) => (id === 'probe' ? ENTRY : null),
                load: (id: string) => (id === ENTRY ? code : null)
            }
        ],
        build: {
            write: false,
            minify: false,
            rollupOptions: { input: 'probe', external: /^astro:/ }
        }
    });
    return output.flatMap((chunk) =>
        Object.entries(chunk.modules ?? {})
            .filter(([, { renderedLength }]) => renderedLength > 0)
            .map(([id]) => id)
    );
}

const sources = walk(WEB_SRC);

/** Modules imported by the `<script>` blocks Astro bundles (`is:inline` ones import nothing). */
function scriptModules(): readonly string[] {
    return sources
        .filter((file) => file.endsWith('.astro'))
        .flatMap((file) =>
            [...readFileSync(file, 'utf8').matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)]
                .flatMap(([, body = '']) => [
                    ...body.matchAll(
                        /\bimport\s*\(?\s*(?:[\w\s{},*$]+?\sfrom\s*)?['"]([^'"]+)['"]/g
                    )
                ])
                .flatMap(([, specifier = '']) => resolveSpecifier(specifier, file) ?? [])
        );
}

const named = sources.filter((file) => file.endsWith('.client.tsx'));
const hydrated = collectIslandUsages().flatMap(({ module }) => module ?? []);
const scripts = scriptModules();
const entries = [...new Set([...named, ...hydrated, ...scripts])]
    .filter((file) => /\.tsx?$/.test(file))
    .sort();

describe('browser bundle of the web', () => {
    it('carries no i18n catalogue', async () => {
        expect(named.length).toBeGreaterThan(100);
        expect(hydrated.some((file) => !file.endsWith('.client.tsx'))).toBe(true);
        expect(scripts.length).toBeGreaterThan(10);
        const modules = await bundledModules(
            entries
                .map(
                    (file, i) =>
                        `import * as m${i} from ${JSON.stringify(file)};\nconsole.log(m${i});`
                )
                .join('\n')
        );

        expect(modules).toEqual(expect.arrayContaining(named.slice(0, 1)));
        expect(modules.filter((id) => CATALOG.test(id))).toEqual([]);
    }, 60_000);

    it('sees a catalogue when a script does import it', async () => {
        const modules = await bundledModules(
            `import { trans } from '@repo/i18n/web'; console.log(trans);`
        );

        expect(modules.some((id) => CATALOG.test(id))).toBe(true);
    }, 60_000);
});
