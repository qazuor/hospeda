/**
 * HOS-3217: `StandaloneLayout` takes an `analytics` prop. Default `true` keeps every
 * existing standalone page measured; a page passes `false` to load no Umami tag.
 * Source-level (an `.astro` cannot be rendered in vitest here).
 */

import { readFileSync } from 'node:fs';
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
