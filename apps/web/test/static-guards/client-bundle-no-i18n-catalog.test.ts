// @vitest-environment node
/**
 * @file client-bundle-no-i18n-catalog.test.ts
 * @description No browser script may carry the i18n catalogues.
 *
 * Pages send the browser only the texts it needs. One value import from a module that also
 * imports the catalogues is enough to add the texts of the three languages (about 2.5 MB) to a
 * script every page loads, and nothing looks broken: it happened with the list of locales.
 *
 * It bundles every `*.client.tsx` island for production, in memory, and looks at which catalogue
 * files survive. It does NOT see `<script>` blocks of `.astro` files, nor an island whose file
 * has another name.
 */
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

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

const islands = readdirSync(resolve(WEB, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.client.tsx'))
    .map((file) => resolve(WEB, 'src', file))
    .sort();

describe('browser bundle of the islands', () => {
    it('carries no i18n catalogue', async () => {
        expect(islands.length).toBeGreaterThan(100);
        const modules = await bundledModules(
            islands
                .map(
                    (file, i) =>
                        `import * as m${i} from ${JSON.stringify(file)};\nconsole.log(m${i});`
                )
                .join('\n')
        );

        expect(modules).toEqual(expect.arrayContaining(islands.slice(0, 1)));
        expect(modules.filter((id) => CATALOG.test(id))).toEqual([]);
    }, 60_000);

    it('sees a catalogue when a script does import it', async () => {
        const modules = await bundledModules(
            `import { trans } from '@repo/i18n/web'; console.log(trans);`
        );

        expect(modules.some((id) => CATALOG.test(id))).toBe(true);
    }, 60_000);
});
