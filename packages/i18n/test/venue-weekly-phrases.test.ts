/** HOS-3194: a weekly agenda entry reads as one correct phrase per weekday and locale. */
import { describe, expect, it } from 'vitest';
import englishVenue from '../src/locales/en/venue.json';
import spanishVenue from '../src/locales/es/venue.json';
import portugueseVenue from '../src/locales/pt/venue.json';

const DAYS = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday'
] as const;

describe('venue weekly agenda phrases (HOS-3194)', () => {
    it('says «Todos los <día>» in lower case and in the plural in es', () => {
        const weekly = spanishVenue.detail.venueEvents.weekly;
        expect(weekly.saturday).toBe('Todos los sábados');
        expect(weekly.friday).toBe('Todos los viernes');
        for (const day of DAYS) expect(weekly[day]).toMatch(/^Todos los [\p{Ll}]+$/u);
    });

    it('says «Every <Day>» in en and agrees in gender in pt', () => {
        expect(englishVenue.detail.venueEvents.weekly.saturday).toBe('Every Saturday');
        expect(portugueseVenue.detail.venueEvents.weekly.saturday).toBe('Todo sábado');
        expect(portugueseVenue.detail.venueEvents.weekly.friday).toBe('Toda sexta-feira');
    });

    it('defines every weekday in every locale', () => {
        for (const venue of [spanishVenue, englishVenue, portugueseVenue]) {
            for (const day of DAYS) {
                expect(venue.detail.venueEvents.weekly[day]).toBeTruthy();
            }
        }
    });
});
