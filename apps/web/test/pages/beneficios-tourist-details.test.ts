/**
 * @file beneficios-tourist-details.test.ts
 * @description HOS-2647: the traveller section of /beneficios keeps only the per-viewer CTA under
 * the plan cards, renders "label: value" without a stray space, and the shared plan action keeps
 * its other call sites untouched. Source-read, because Astro pages cannot be rendered in Vitest.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string): string => readFileSync(resolve(__dirname, '../../src', rel), 'utf8');

/** The `<TouristPlanAction ...>` opening tags of a source file. */
const actionTags = (source: string): readonly string[] =>
    source.match(/<TouristPlanAction[\s\S]*?\/>/g) ?? [];

describe('/beneficios traveller section', () => {
    const page = read('pages/[lang]/beneficios/index.astro');

    it('hides the comparison copy under the plan cards but keeps the compare behaviour', () => {
        const tags = actionTags(page);

        expect(tags).toHaveLength(1);
        expect(tags[0]).toContain('mode="compare"');
        expect(tags[0]).toContain('showComparisonCopy={false}');
    });

    it('keeps the action a client island so the page stays session-blind', () => {
        expect(actionTags(page)[0]).toMatch(/client:(visible|idle|load)/);
    });
});

describe('TouristPlanBenefits value rendering', () => {
    const source = read('components/billing/TouristPlanBenefits.astro');

    // Astro keeps the whitespace text nodes a multi-line fragment leaves around `{': '}` and
    // inside `<strong>` (measured on staging: `<span> Favoritos :  <strong> 5 </strong>  </span>`),
    // and Vitest cannot render `.astro` (see test/components/experience/ExperienceMeetingPoint.test.ts),
    // so the strictest check available is that the value markup has NO whitespace between its parts.
    it('writes label, colon and value with no whitespace between them in the source', () => {
        const markup =
            /<span>\{t\(benefit\.labelKey\)\}\{benefit\.value === 'yes' \? null : \(<Fragment>\{': '\}<strong class="tourist-plans__value">\{[^\n]*\}<\/strong><\/Fragment>\)\}<\/span>/;

        expect(source).toMatch(markup);
    });
});

describe('other TouristPlanAction call sites', () => {
    it('keeps /planes/turistas on the default and closing modes, without the new prop', () => {
        const tags = actionTags(read('pages/[lang]/planes/turistas/index.astro'));

        expect(tags.join('')).not.toContain('showComparisonCopy');
        expect(tags).toHaveLength(2);
        expect(tags.filter((tag) => tag.includes('mode='))).toHaveLength(1);
        expect(tags.join('')).toContain('mode="closing"');
        expect(tags.join('')).not.toContain('mode="compare"');
    });
});
