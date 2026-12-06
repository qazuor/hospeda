/**
 * @file faq-line-breaks.test.ts
 * @description HOS-1019 / HOS-2208: a FAQ answer is stored as plain text, so its
 * `\n` only becomes a visible line break when the element that renders it keeps
 * whitespace (`white-space: pre-line` / `pre-wrap`). Both surfaces that show an
 * answer outside the textarea must keep that rule:
 *  - the editor view mode (`FaqEditor.module.css`, `.answer`)
 *  - the public accordion (`shared/ui/FaqAccordion.astro`, `p`)
 *
 * The FAQPage JSON-LD keeps the raw text on purpose (a crawler reads `\n` as is).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

/** Body of the first rule whose selector line is exactly `selector`. */
const ruleBody = ({ css, selector }: { css: string; selector: string }): string => {
    const start = css.lastIndexOf(`${selector} {`);
    expect(start, `rule ${selector} not found`).toBeGreaterThanOrEqual(0);
    return css.slice(start, css.indexOf('}', start));
};

describe('FAQ answers keep their line breaks', () => {
    it('editor view mode answer preserves newlines', () => {
        const css = read('../../../src/components/account/editor/FaqEditor.module.css');
        expect(ruleBody({ css, selector: '.answer' })).toMatch(/white-space:\s*pre-(wrap|line)/);
    });

    it('public accordion answer preserves newlines', () => {
        const astro = read('../../../src/components/shared/ui/FaqAccordion.astro');
        expect(ruleBody({ css: astro, selector: 'p' })).toMatch(/white-space:\s*pre-(wrap|line)/);
    });

    it('FAQPage JSON-LD passes the answer through without HTML injection', () => {
        const astro = read('../../../src/components/seo/FAQPageJsonLd.astro');
        expect(astro).toContain('text: section.body');
        expect(astro).not.toMatch(/<br|replace\(/);
    });
});
