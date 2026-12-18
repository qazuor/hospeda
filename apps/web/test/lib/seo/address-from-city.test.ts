import { describe, expect, it } from 'vitest';
import { parseCityPathToAddress } from '../../../src/lib/seo/address-from-city';

describe('parseCityPathToAddress (SPEC-095)', () => {
    it('parses an Argentine 4-segment path into locality + region + country', () => {
        const result = parseCityPathToAddress({
            cityName: 'Concepción del Uruguay',
            cityPath: '/argentina/litoral/entre-rios/concepcion-del-uruguay'
        });
        expect(result.addressLocality).toBe('Concepción del Uruguay');
        expect(result.addressRegion).toBe('Entre Ríos');
        expect(result.addressCountry).toBe('AR');
    });

    it('uses the official name for the autonomous city', () => {
        const result = parseCityPathToAddress({
            cityName: 'Buenos Aires',
            cityPath: '/argentina/pampeana/ciudad-autonoma-de-buenos-aires/buenos-aires'
        });

        expect(result.addressRegion).toBe('Ciudad Autónoma de Buenos Aires');
    });

    it.each(['unknown-province', 'constructor'])('omits an unrecognized province (%s)', (slug) => {
        const result = parseCityPathToAddress({
            cityName: 'Colón',
            cityPath: `/argentina/litoral/${slug}/colon`
        });

        expect(result).toStrictEqual({ addressLocality: 'Colón', addressCountry: 'AR' });
    });

    it('omits addressRegion when the path lacks a province segment', () => {
        const result = parseCityPathToAddress({
            cityName: 'Buenos Aires',
            cityPath: '/argentina/buenos-aires'
        });
        expect(result).not.toHaveProperty('addressRegion');
        expect(result.addressLocality).toBe('Buenos Aires');
    });

    it('handles an empty path defensively', () => {
        const result = parseCityPathToAddress({ cityName: '', cityPath: '' });
        expect(result.addressLocality).toBe('');
        expect(result).not.toHaveProperty('addressRegion');
        expect(result.addressCountry).toBe('AR');
    });

    it('hardcodes addressCountry to AR for MVP', () => {
        const result = parseCityPathToAddress({
            cityName: 'Colón',
            cityPath: '/argentina/litoral/entre-rios/colon'
        });
        expect(result.addressCountry).toBe('AR');
    });
});
