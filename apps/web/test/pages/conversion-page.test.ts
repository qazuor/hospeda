/**
 * @file conversion-page.test.ts
 * @description What the page of the proposal declares (HOS-55, US-18). Vitest cannot render
 * `.astro`: the gate and the editor resolver have their own tests, and the island too.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const PAGE = 'pages/[lang]/mi-cuenta/propiedades/[id]/conversion.astro';
const source = readFileSync(resolve(SRC, PAGE), 'utf8');

/** The files of `src` that name something, relative to it. */
function filesNaming(text: string): readonly string[] {
    return readdirSync(SRC, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.(astro|tsx?)$/.test(entry.name))
        .map((entry) => resolve(entry.parentPath, entry.name))
        .filter((path) => readFileSync(path, 'utf8').includes(text))
        .map((path) => relative(SRC, path))
        .sort();
}

describe('the page of the proposal', () => {
    it('checks the access before any read', () => {
        const gate = source.indexOf(
            "guardPublisherArea({ astro: Astro, area: 'accommodationEdit' })"
        );
        expect(source).toContain('export const prerender = false;');
        expect(gate).toBeGreaterThan(-1);
        expect(source.indexOf('resolveEditorPage({')).toBeGreaterThan(gate);
        expect(source.indexOf('conversionApi.read(')).toBeGreaterThan(
            source.indexOf('resolveEditorPage({')
        );
    });

    it('answers 404 only when there is no proposal, and 503 when it could not be read', () => {
        expect(source).toContain('if (!conversion && (read.ok || read.error.status === 404)) {');
        expect(source).toContain("buildAccountNotFoundTarget({ locale, back: 'properties' })");
        expect(source).toContain('if (!conversion) Astro.response.status = 503;');
        expect(source).toContain("Astro.response.headers.set('cache-control', 'no-store');");
    });

    it('leaves a support session without answers', () => {
        expect(source).toContain('Boolean(Astro.locals.user?.actingAs)');
        expect(source).toContain('isReadOnly={isSupportSession}');
    });
});

describe('the other pages of a listing', () => {
    it('do not ask for a proposal nor show one', () => {
        expect(filesNaming('lib/api/conversion-endpoints')).toEqual([
            'components/host/conversion/use-conversion-decision.ts',
            // The module itself, in its own header.
            'lib/api/conversion-endpoints.ts',
            PAGE
        ]);
        expect(filesNaming("host/ConversionReview.client'")).toEqual([PAGE]);
    });
});
