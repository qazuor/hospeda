/**
 * HOS-2941 (spec §6.1, AC-4) — the featured-listing guide may only claim what
 * the code does. These are the promises the spec forbids: a guaranteed first
 * place, instant effect, a boost from the trial, or a claim about what does or
 * does not move a listing inside its tier (reviews and the visitor's sort do).
 * Prices and durations with numbers are covered by `pnpm check:help-values`.
 *
 * @module test/featured-listing-claims
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PLAN_TIER_WORDS } from '../../../scripts/check-help-values';
import { HELP_ARTICLES } from '../src/help-index';

const FORBIDDEN: ReadonlyArray<{ readonly label: string; readonly pattern: RegExp }> = [
    {
        label: 'first place promise',
        pattern: /sal[ií]s primero|aparec[eé]s primero|primer lugar garantizado/i
    },
    { label: 'position 1', pattern: /posici[oó]n\s*1\b|arriba de todo/i },
    {
        label: 'position gain from content',
        pattern: /mejor[aá]\s+tu\s+(descripci|fotos|rese)|subir de posici/i
    },
    {
        label: 'negative claim that content or reviews never change the place',
        pattern:
            /(rese[nñ]as?|fotos?|completar la ficha)[^.\n]*(no cambia|no mueve|no modifica)[^.\n]*(lugar|posici)/i
    },
    { label: 'instant effect', pattern: /al instante|inmediatamente|en el acto/i },
    {
        label: 'the free trial features the listing',
        pattern:
            /prueba gratis[^.\n]{0,40}\b(te destaca|te destaque|destaca tu|destacan|te hace aparecer|te posiciona)\b/i
    }
];

const guide = HELP_ARTICLES.find((article) => article.id === 'featured-listing');
const text = JSON.stringify(guide);

const readLocale = (file: string): string =>
    readFileSync(new URL(`../../i18n/src/locales/es/${file}`, import.meta.url), 'utf8');

describe('featured-listing guide claims', () => {
    it('exists in the index', () => {
        expect(guide).toBeDefined();
    });

    it.each(FORBIDDEN)('does not contain: $label', ({ pattern }) => {
        expect(text).not.toMatch(pattern);
    });

    it('catches the phrasings it forbids (the patterns are not vacuous)', () => {
        const bad = [
            'Que completar la ficha, sumar fotos o juntar reseñas cambie su lugar: no cambia el lugar.',
            'Con la prueba gratis te destaque.',
            'Con la prueba gratis tu ficha te destaca igual.'
        ];
        for (const sample of bad) {
            expect(FORBIDDEN.some(({ pattern }) => pattern.test(sample))).toBe(true);
        }
    });

    it('names no plan tier word', () => {
        const folded = text
            .normalize('NFD')
            .replace(/\p{Diacritic}/gu, '')
            .toLowerCase();
        for (const word of PLAN_TIER_WORDS) {
            expect(folded).not.toMatch(new RegExp(`(?<![a-z0-9])${word}(?![a-z0-9])`));
        }
    });

    it('uses the badge texts the cards really show (read from the locale files)', () => {
        const accommodationBadge = JSON.parse(readLocale('accommodations.json')).detail.badges
            .featured as string;
        const experienceBadge = JSON.parse(readLocale('experience.json')).card.featured as string;
        expect(accommodationBadge).toBe('Destacado');
        expect(experienceBadge).toBe('Destacada');
        expect(text).toContain(`«${accommodationBadge}»`);
        expect(text).toContain(`«${experienceBadge}»`);
    });

    it('states the true claim about position', () => {
        expect(text).toContain('antes que las que no lo están');
    });
});
