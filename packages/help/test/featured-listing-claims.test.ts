/**
 * HOS-2941 (spec §6.1, AC-4) — the featured-listing guide may only claim what
 * the code does. These are the promises the spec forbids: a guaranteed first
 * place, instant effect, a boost from the trial, or a position gain from
 * completing the listing. Plan names, prices and numeric durations are covered
 * by `pnpm check:help-values`.
 *
 * @module test/featured-listing-claims
 */

import { describe, expect, it } from 'vitest';
import { HELP_ARTICLES } from '../src/help-index';

const FORBIDDEN: ReadonlyArray<{ readonly label: string; readonly pattern: RegExp }> = [
    {
        label: 'first place promise',
        pattern: /sal[ií]s primero|apareces primero|aparec[eé]s primero/i
    },
    { label: 'position 1', pattern: /posici[oó]n\s*1\b|primer lugar garantizado|arriba de todo/i },
    {
        label: 'position gain from content',
        pattern: /mejor[aá]\s+tu\s+(descripci|fotos|rese)|subir de posici/i
    },
    { label: 'instant effect', pattern: /al instante|inmediatamente|en el acto/i },
    { label: 'trial features', pattern: /con la prueba gratis\s+(apar|sal|qued)/i },
    { label: 'plan named with "con el plan"', pattern: /con el plan\s+\p{L}/iu }
];

const guide = HELP_ARTICLES.find((article) => article.id === 'featured-listing');

describe('featured-listing guide claims', () => {
    it('exists in the index', () => {
        expect(guide).toBeDefined();
    });

    it.each(FORBIDDEN)('does not contain: $label', ({ pattern }) => {
        const text = JSON.stringify(guide?.locales ?? guide);
        expect(text).not.toMatch(pattern);
    });

    it('states the two true claims about position', () => {
        const text = JSON.stringify(guide?.locales ?? guide);
        expect(text).toContain('antes que las que no lo están');
        expect(text).toContain('Destacado');
    });
});
