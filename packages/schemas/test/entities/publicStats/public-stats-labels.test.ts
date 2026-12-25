import { describe, expect, it } from 'vitest';
import {
    getPublicStatsCountryName,
    getPublicStatsRegionName,
    getPublicStatsRowLabel,
    type PublicStatsLabelCopy
} from '../../../src/entities/publicStats/public-stats-labels.js';

const copy: PublicStatsLabelCopy = {
    channelNames: { direct: 'Directo' },
    deviceNames: { laptop: 'Notebook' },
    contactNames: { PHONE_CLICK: 'Llamada' },
    verticals: { all: 'Todo', accommodation: 'Alojamientos' },
    typeNames: { accommodation: { COUNTRY_HOUSE: 'Casa de campo' } }
};

const label = (metric: string, key: string, vertical?: string) =>
    getPublicStatsRowLabel({ metric, key, copy, locale: 'es', vertical });

describe('public stats row labels', () => {
    it('resolves countries and Argentine provinces', () => {
        expect(getPublicStatsCountryName({ code: 'AR', locale: 'es' })).toBe('Argentina');
        expect(getPublicStatsRegionName({ key: 'AR-E', locale: 'es' })).toBe('Entre Ríos');
        expect(getPublicStatsRegionName({ key: 'US-CA', locale: 'es' })).toBe('US-CA');
    });

    it('names the keys of every coded metric', () => {
        expect(label('devices', 'laptop')).toBe('Notebook');
        expect(label('regions', 'AR-E')).toBe('Entre Ríos');
        expect(label('channels', 'direct')).toBe('Directo');
        expect(label('contactClicks', 'PHONE_CLICK')).toBe('Llamada');
        expect(label('topCategories', 'accommodation')).toBe('Alojamientos');
        expect(label('topCategories', 'COUNTRY_HOUSE', 'accommodation')).toBe('Casa de campo');
    });

    it('humanizes an unknown code and keeps a key that already is a name', () => {
        expect(label('publishedListingsByType', 'BED_AND_BREAKFAST', 'accommodation')).toBe(
            'Bed and breakfast'
        );
        expect(label('topDestinations', 'Colón')).toBe('Colón');
    });
});
