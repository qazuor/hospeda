/** HOS-2279: the «Destacado» mark on venue events exists in es, en and pt and never names a plan. */

import { describe, expect, it } from 'vitest';
import en from '../src/locales/en/venue.json';
import es from '../src/locales/es/venue.json';
import pt from '../src/locales/pt/venue.json';

describe('venue.events.featured', () => {
    it('has the translated label in every locale', () => {
        expect(es.events.featured).toBe('Destacado');
        expect(en.events.featured).toBe('Featured');
        expect(pt.events.featured).toBe('Destaque');
    });

    it('never mentions a plan', () => {
        for (const locale of [es, en, pt]) {
            expect(locale.events.featured).not.toMatch(/premium|pro\b|plan/i);
        }
    });

    it('keeps the same keys under venue.events in every locale', () => {
        expect(Object.keys(en.events)).toEqual(Object.keys(es.events));
        expect(Object.keys(pt.events)).toEqual(Object.keys(es.events));
    });
});
