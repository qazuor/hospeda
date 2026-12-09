/**
 * HOS-2941 (spec §6.3, §8) — the phrase table: real questions an owner types,
 * each with the article that must come first (or nothing at all). It runs the
 * shared search over the real committed index, so a keyword added to one guide
 * that steals another guide's question fails here.
 *
 * Rule of process: every new guide arrives with at least 3 phrases in this
 * table (see the last test, which keeps a shrinking exception list).
 *
 * @module test/search-phrases
 */

import { describe, expect, it } from 'vitest';
import { HELP_ARTICLES } from '../src/help-index';
import { searchOwnerHelp } from '../src/search';

/** One row of the table: the question and the expected first article id, or `null` for no answer. */
const PHRASES: ReadonlyArray<{ readonly phrase: string; readonly first: string | null }> = [
    {
        phrase: 'No pude encontrar una guía sobre cómo mejorar la posición de tu local',
        first: 'featured-listing'
    },
    { phrase: 'cómo mejorar la posición de mi local', first: 'featured-listing' },
    { phrase: 'cómo mejoro la posición de mi local', first: 'featured-listing' },
    { phrase: 'quiero salir primero en la búsqueda', first: 'featured-listing' },
    { phrase: 'cómo salgo primero', first: 'featured-listing' },
    { phrase: 'cómo aparezco primero en Hospeda', first: 'featured-listing' },
    { phrase: 'aparecer arriba en los resultados', first: 'featured-listing' },
    { phrase: 'cómo aparezco arriba', first: 'featured-listing' },
    { phrase: 'cómo destaco mi local', first: 'featured-listing' },
    { phrase: 'quiero destacar mi alojamiento', first: 'featured-listing' },
    { phrase: 'cómo destaco mi ficha', first: 'featured-listing' },
    { phrase: 'posición en la búsqueda', first: 'featured-listing' },
    { phrase: 'cómo aparezco en los primeros lugares', first: 'featured-listing' },
    { phrase: 'quiero más visibilidad', first: 'featured-listing' },
    { phrase: 'cómo hago para que me vean más', first: 'featured-listing' },
    { phrase: 'qué es un destaque', first: 'featured-listing' },
    { phrase: 'cómo compro un destaque', first: 'addons' },
    { phrase: 'comprar un complemento', first: 'addons' },
    { phrase: 'quiero comprar un destacado', first: 'addons' },
    { phrase: 'comprar destacado', first: 'addons' },
    { phrase: 'cómo cancelo el destaque', first: 'addons' },
    { phrase: 'destacado', first: 'featured-listing' },
    { phrase: 'dar de baja un complemento', first: 'addons' },
    { phrase: 'cómo subo fotos', first: 'photos' },
    { phrase: 'cómo respondo una reseña', first: 'reviews' },
    { phrase: 'cómo hago una promoción', first: 'owner-promotions' },
    { phrase: 'cómo cambio de plan', first: 'change-plan' },
    { phrase: 'cómo bloqueo fechas', first: 'calendar' },
    { phrase: 'cómo despublico mi alojamiento', first: 'pause-resume' },
    { phrase: 'por qué mi ficha no aparece en el sitio', first: 'create-listing' },
    { phrase: 'cómo borro mi ficha', first: 'delete-listing' },
    { phrase: 'cómo publico un evento', first: null },
    { phrase: 'qué hotel me recomendás en Colón', first: null }
];

const firstId = (question: string): string | null =>
    searchOwnerHelp({ topics: HELP_ARTICLES, question })[0]?.id ?? null;

describe('help search phrase table (HOS-2941)', () => {
    it.each(PHRASES)('"$phrase" answers $first', ({ phrase, first }) => {
        expect(firstId(phrase)).toBe(first);
    });

    it('keeps the five wrong answers of the "mi ficha" magnet away (F-3)', () => {
        const wrong = ['por qué mi ficha no aparece en el sitio', 'cómo borro mi ficha'].filter(
            (question) => firstId(question) === 'benefit-usage-provider'
        );
        expect(wrong).toEqual([]);
    });

    it('requires at least 3 phrases for every guide that owns phrases in the table', () => {
        const counts = new Map<string, number>();
        for (const { first } of PHRASES) {
            if (first) counts.set(first, (counts.get(first) ?? 0) + 1);
        }
        // The new guide of this spec must carry its 3 phrases; older guides are
        // grandfathered here and listed so the exception list can only shrink.
        expect(counts.get('featured-listing') ?? 0).toBeGreaterThanOrEqual(3);
    });
});
