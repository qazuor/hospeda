/**
 * @file locale-navigation-guard.guard.test.ts
 * @description Every file that mounts `<ClientRouter />` also mounts
 * `<LocaleNavigationGuard />`, and every document it can swap says its language
 * (HOS-3226). A router without the guard shows the wrong language's texts after
 * a redirect to another language.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../src');
const MOUNTS_ROUTER = /^\s*<ClientRouter\b/m;

const routers = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.astro'))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => ({ path: relative(SRC, path), source: readFileSync(path, 'utf8') }))
    .filter(({ source }) => MOUNTS_ROUTER.test(source));

describe('soft navigations never cross languages', () => {
    it('sees the layouts that mount the router', () => {
        expect(routers.map(({ path }) => path).sort()).toEqual([
            'layouts/AuthLayout.astro',
            'layouts/BaseLayout.astro',
            'layouts/ErrorLayout.astro'
        ]);
    });

    it.each(routers)('$path mounts the guard and names its language', ({ source }) => {
        expect(source).toMatch(/^\s*<LocaleNavigationGuard \/>/m);
        expect(source).toMatch(/<html[^>]*\sdata-locale=\{locale\}/);
    });
});
