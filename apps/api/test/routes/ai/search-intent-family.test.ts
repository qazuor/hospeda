/**
 * HOS-55 (U6.4b): what the model answers about complexes and hotels becomes the
 * `family` value the public listing accepts, and nothing else changes.
 *
 * The model is never called: each case is the object it would return. The whole
 * route, with the count of complexes, is in `test/integration/ai/search-chat.test.ts`.
 */
import {
    AccommodationSearchHttpSchema,
    AccommodationTypeEnum,
    type SearchIntentEntities
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveSearchFamily } from '../../../src/routes/ai/protected/search-chat.family';
import { normalizeSearchModelOutput } from '../../../src/routes/ai/protected/search-chat.model-output';
import { buildConversationalSearchPrompt } from '../../../src/routes/ai/protected/search-chat.prompt';
import {
    buildSearchGlossary,
    COMPLEX_TERMS
} from '../../../src/routes/ai/protected/search-glossary';
import { mapIntentToSearchParams } from '../../../src/routes/ai/protected/search-intent.mapper';

/** Search params for the entities a model returned. */
const paramsFor = (entities: Record<string, unknown>) =>
    mapIntentToSearchParams(
        normalizeSearchModelOutput({ value: { confidence: 0.9, entities } }).entities
    );

const promptFor = (multiUnitAvailable?: boolean) =>
    buildConversationalSearchPrompt({
        history: [],
        message: 'cabaña en Colón',
        locale: 'es',
        multiUnitAvailable
    });

const typeLine = (glossary: string, type: string) =>
    glossary.split('\n').find((line) => line.trim().startsWith(`${type}:`)) ?? '';

describe('from the model answer to the search params', () => {
    it.each([
        ['un complejo con pileta', { family: 'MULTI', hasPool: true }, { family: 'MULTI' }],
        [
            'cabañas en complejo',
            { family: 'MULTI', accommodationType: 'CABIN' },
            { family: 'MULTI', type: 'CABIN' }
        ],
        ['sin complejos', { family: 'SINGLE' }, { family: 'SINGLE' }]
    ])('"%s" keeps the family, and the listing accepts it', (_message, entities, expected) => {
        const params = paramsFor(entities);

        expect(params).toMatchObject(expected);
        expect(AccommodationSearchHttpSchema.parse(params).family).toBe(expected.family);
    });

    it('"un hotel" is the class HOTEL, without family', () => {
        expect(paramsFor({ accommodationType: 'HOTEL', family: null })).toEqual({ type: 'HOTEL' });
    });

    it.each([
        ['null', { family: null }],
        ['absent', {}],
        ['a row value', { family: 'COMPLEX' }],
        ['another case', { family: 'multi' }],
        ['another type', { family: true }]
    ])('a family that is %s adds nothing and keeps the rest', (_case, family) => {
        expect(paramsFor({ accommodationType: 'CABIN', hasPool: true, ...family })).toEqual({
            type: 'CABIN',
            hasPool: 'true'
        });
    });
});

describe('resolveSearchFamily', () => {
    const entities: SearchIntentEntities = { family: 'MULTI', hasPool: true };
    const base = {
        entities,
        previousEntities: undefined,
        isNewSearch: undefined,
        message: 'un complejo con pileta',
        multiUnitAvailable: true
    } as const;

    it('keeps the family when there are complexes', () => {
        expect(resolveSearchFamily(base)).toBe(entities);
    });

    it('drops it, and only it, when there are none', () => {
        expect(resolveSearchFamily({ ...base, multiUnitAvailable: false })).toEqual({
            hasPool: true
        });
    });

    it('returns entities without family untouched', () => {
        const plain: SearchIntentEntities = { accommodationType: AccommodationTypeEnum.HOTEL };
        expect(resolveSearchFamily({ ...base, entities: plain, multiUnitAvailable: false })).toBe(
            plain
        );
    });

    it.each([
        ['new search that does not name it', true, 'hotel en Colón', false],
        ['new search that names it again', true, 'otro complejo en Colón', true],
        ['new search that describes it', true, 'un predio con varias cabañas en Concordia', true],
        ['new search that describes it in pt', true, 'várias cabanas no mesmo lugar', true],
        ['refinement', false, 'con pileta', true],
        ['turn the model did not classify', undefined, 'con pileta', true]
    ])('carried from the previous turn, %s', (_case, isNewSearch, message, kept) => {
        const result = resolveSearchFamily({
            ...base,
            previousEntities: { family: 'MULTI' },
            isNewSearch,
            message
        });
        expect(result.family).toBe(kept ? 'MULTI' : undefined);
    });
});

describe('request prompt', () => {
    it('does not mention families nor move a word while there are no complexes', () => {
        expect(promptFor(false)).toBe(promptFor());
        expect(promptFor()).not.toContain('FAMILY RULES');
        expect(typeLine(buildSearchGlossary(), 'RESORT')).toContain('complejo de cabañas');
    });

    it('explains the family and stops calling a complex a resort when there are', () => {
        const prompt = promptFor(true);
        const resortTerms = typeLine(prompt, 'RESORT')
            .split(':')
            .slice(1)
            .join(':')
            .split(',')
            .map((term) => term.trim());

        expect(prompt).toContain('FAMILY RULES');
        for (const term of Object.values(COMPLEX_TERMS).flat()) {
            expect(prompt).toContain(term);
            expect(resortTerms).not.toContain(term);
        }
        expect(resortTerms).toContain('complejo turístico');
    });

    it('only touches the RESORT line of the glossary', () => {
        const before = buildSearchGlossary().split('\n');
        const after = buildSearchGlossary({ multiUnitAvailable: true }).split('\n');

        const changed = before.filter((line, index) => line !== after[index]);
        expect(after).toHaveLength(before.length);
        expect(changed).toHaveLength(1);
        expect(changed[0]).toContain('RESORT:');
    });
});
