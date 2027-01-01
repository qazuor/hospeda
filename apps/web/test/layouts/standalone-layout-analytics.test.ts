/**
 * HOS-3217: `StandaloneLayout` takes an `analytics` prop. Default `true` keeps every
 * existing standalone page measured; a page passes `false` to load no Umami tag.
 * Source-level (an `.astro` cannot be rendered in vitest here).
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const layout = readFileSync(resolve(__dirname, '../../src/layouts/StandaloneLayout.astro'), 'utf8');
const standalonePages = [
    'funcionalidades/index.astro',
    'presentacion/index.astro',
    'presentacion/alojamientos/index.astro'
].map((p) => readFileSync(resolve(__dirname, '../../src/pages/[lang]', p), 'utf8'));

describe('StandaloneLayout analytics prop', () => {
    it('defaults to true and gates the Umami tag on it', () => {
        expect(layout).toMatch(/readonly analytics\?: boolean/);
        expect(layout).toMatch(/analytics = true/);
        expect(layout).toContain('{analytics && <UmamiScript />}');
    });

    it('is not turned off by any other standalone page', () => {
        for (const source of standalonePages) expect(source).not.toContain('analytics={false}');
    });
});

describe('StandaloneLayout session readers (HOS-3464)', () => {
    /** Every component the layout mounts, by the module it is imported from. */
    const imports = [...layout.matchAll(/^import (.+) from '@\/([^']+)';$/gm)].map(
        ([, names, path]) => ({ names: names ?? '', path: path ?? '' })
    );
    const sourceOf = (path: string) => {
        const base = resolve(__dirname, '../../src', path);
        const file = [base, `${base}.tsx`, `${base}.ts`, `${base}/index.ts`].find((candidate) =>
            existsSync(candidate)
        );
        if (!file) throw new Error(`Cannot read ${path}: its session reads would go unseen`);
        return readFileSync(file, 'utf8');
    };
    const sessionReaders = imports.filter(({ path }) =>
        /auth-cache|auth-client|useSession|act-as-state|auth\/me|get-session/.test(sourceOf(path))
    );

    it('mounts a single session reader, which a page can leave out', () => {
        // An import written in another shape must not slip past the list above.
        expect(imports).toHaveLength(layout.match(/^import /gm)?.length ?? 0);
        expect(sessionReaders.map(({ names }) => names)).toEqual(['{ ActAsBar }']);
        expect(layout).toMatch(/actAsBar = true/);
        expect(layout.match(/<ActAsBar\b/g)).toHaveLength(1);
        expect(layout).toContain('{actAsBar && <ActAsBar client:idle locale={locale} />}');
    });

    it('keeps the operator bar on every other standalone page', () => {
        for (const source of standalonePages) expect(source).not.toContain('actAsBar={false}');
    });
});
