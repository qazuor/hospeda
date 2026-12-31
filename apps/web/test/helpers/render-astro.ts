/**
 * @file render-astro.ts
 * @description Renders a real `.astro` component to HTML inside a Vitest file.
 *
 * This app's Vitest config has no Astro plugin (see `vitest.config.ts`), so importing an `.astro`
 * file from a test fails. This helper starts a separate Vite server in middleware mode, built by
 * Astro's own `getViteConfig`, and renders through the Container API. It opens no port, watches no
 * file and reads no environment file. Starting it takes seconds: use it for what only the rendered
 * page can prove, and share one renderer per test file.
 */

import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const WEB_ROOT = resolve(import.meta.dirname, '../..');
const PACKAGES_ROOT = resolve(WEB_ROOT, '../../packages');

/** Workspace packages read from source, as in `vitest.config.ts`: tests do not build them. */
const SOURCE_PACKAGES = [
    'config',
    'help',
    'i18n',
    'icons',
    'logger',
    'media',
    'portal-routes',
    'schemas',
    'utils'
] as const;

/** The part of Vite this helper uses. */
interface ViteModule {
    readonly createServer: (config: object) => Promise<{
        readonly ssrLoadModule: (url: string) => Promise<Record<string, unknown>>;
        readonly close: () => Promise<void>;
    }>;
}

/** Load the Vite that Astro itself uses: this app does not depend on Vite directly. */
async function loadAstroVite(): Promise<ViteModule> {
    const astroConfigPath = createRequire(import.meta.url).resolve('astro/config');
    const vitePath = createRequire(astroConfigPath).resolve('vite');
    return import(pathToFileURL(vitePath).href);
}

/** What the server knows of a request when it renders a page. */
export interface AstroPageContext {
    readonly params: Record<string, string>;
    readonly locals: Record<string, unknown>;
    readonly url: string;
}

/** A running renderer. Close it in `afterAll`. */
export interface AstroRenderer {
    /**
     * @param input.component - Path from the app root, e.g. `/src/components/X.astro`.
     * @param input.props - Its props.
     * @param input.page - Only for a page: its route params, its `locals` and its address.
     * @returns The HTML the server would send for it.
     */
    readonly render: (input: {
        readonly component: string;
        readonly props: Record<string, unknown>;
        readonly page?: AstroPageContext;
    }) => Promise<string>;
    readonly close: () => Promise<void>;
}

/**
 * Start a renderer for this app's Astro components, React islands included.
 *
 * @returns The renderer.
 */
export async function createAstroRenderer(): Promise<AstroRenderer> {
    const [{ getViteConfig }, { default: react }, { createServer }] = await Promise.all([
        import('astro/config'),
        import('@astrojs/react'),
        loadAstroVite()
    ]);
    // A place with nothing in it, so a developer's local settings cannot change what is rendered.
    const envDir = join(tmpdir(), 'hospeda-web-render-astro-empty');
    const config = await getViteConfig(
        {
            resolve: {
                alias: {
                    '@': resolve(WEB_ROOT, 'src'),
                    '@repo/feedback/schemas': resolve(PACKAGES_ROOT, 'feedback/src/schemas'),
                    ...Object.fromEntries(
                        SOURCE_PACKAGES.map((name) => [
                            `@repo/${name}`,
                            resolve(PACKAGES_ROOT, name, 'src')
                        ])
                    )
                }
            },
            server: { middlewareMode: true, hmr: false, ws: false, watch: null },
            optimizeDeps: { noDiscovery: true, include: [] },
            appType: 'custom',
            logLevel: 'error'
        },
        {
            configFile: false,
            root: WEB_ROOT,
            output: 'server',
            integrations: [react()],
            logLevel: 'error',
            devToolbar: { enabled: false },
            vite: { envDir }
        }
    )({ mode: 'development', command: 'serve' });
    const server = await createServer({ ...config, configFile: false });
    const { experimental_AstroContainer: Container } = (await server.ssrLoadModule(
        'astro/container'
    )) as unknown as typeof import('astro/container');
    const container = await Container.create();
    const reactRenderer = await server.ssrLoadModule('@astrojs/react/server.js');
    container.addServerRenderer({
        name: '@astrojs/react',
        renderer: reactRenderer.default as never
    });
    container.addClientRenderer({
        name: '@astrojs/react',
        entrypoint: '@astrojs/react/client.js'
    });
    return {
        render: async ({ component, props, page }) => {
            const loaded = await server.ssrLoadModule(component);
            return container.renderToString(loaded.default as never, {
                props,
                ...(page && {
                    params: page.params,
                    locals: page.locals as never,
                    request: new Request(page.url),
                    partial: false
                })
            });
        },
        close: () => server.close()
    };
}
