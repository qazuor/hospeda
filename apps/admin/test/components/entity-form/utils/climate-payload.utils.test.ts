import { describe, expect, it } from 'vitest';
import { normalizeClimateBlock } from '@/components/entity-form/utils/climate-payload.utils';

const note = { es: 'Húmedo', en: '', pt: '' };

describe('normalizeClimateBlock (HOS-4607)', () => {
    it.each([
        ['typed and erased', { seasons: { spring: { avgTempMinC: '' } } }],
        ['only blanks', { bestSeason: '', bestMonths: { from: '', to: '' }, note: { es: ' ' } }],
        ['empty', {}]
    ])('answers null for a climate without values: %s', (_name, climate) => {
        expect(normalizeClimateBlock({ payload: { name: 'Caseros', climate } })).toEqual({
            name: 'Caseros',
            climate: null
        });
    });

    it('adds the seasons that the schema asks for when only the best one was chosen', () => {
        expect(normalizeClimateBlock({ payload: { climate: { bestSeason: 'spring' } } })).toEqual({
            climate: { bestSeason: 'spring', seasons: {} }
        });
    });

    it('drops the erased values and keeps the others, zero included', () => {
        const climate = {
            bestSeason: 'spring',
            bestMonths: { from: '', to: '' },
            seasons: {
                spring: { avgTempMinC: 0, avgTempMaxC: 20, rainfallMm: '' },
                winter: { avgTempMinC: '' }
            },
            note
        };

        expect(normalizeClimateBlock({ payload: { climate } })).toEqual({
            climate: {
                bestSeason: 'spring',
                seasons: { spring: { avgTempMinC: 0, avgTempMaxC: 20 } },
                note
            }
        });
    });

    it.each([
        [{ name: 'Caseros' }],
        [{ climate: null }]
    ])('leaves a payload without a climate object as it was: %o', (payload) => {
        expect(normalizeClimateBlock({ payload })).toEqual(payload);
    });
});
