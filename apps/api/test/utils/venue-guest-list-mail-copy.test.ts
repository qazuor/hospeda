import type { VenueGuestListMailCopyInput } from '@repo/notifications';
import { describe, expect, it } from 'vitest';
import { resolveVenueGuestListMailCopy } from '../../src/utils/venue-guest-list/mail-copy';

const base: VenueGuestListMailCopyInput = {
    locale: 'es',
    kind: 'CONFIRMED',
    eventTitle: 'Noche de música en vivo',
    venueName: 'Parador de Ejemplo',
    occurrenceDate: '2026-12-26',
    startTime: '22:00',
    closesDate: '2026-12-26',
    closesTime: '21:00',
    partySize: 3,
    guestName: null
};

const text = (input: VenueGuestListMailCopyInput) => {
    const copy = resolveVenueGuestListMailCopy(input);
    return [copy.subject, copy.heading, copy.cta, ...copy.paragraphs].join(' | ');
};

describe('resolveVenueGuestListMailCopy', () => {
    it('confirmed: names the event, venue, date, start, closing time and party size, with no placeholder left', () => {
        const copy = resolveVenueGuestListMailCopy(base);
        const all = text(base);
        expect(copy.subject).toContain('Noche de música en vivo');
        expect(all).toContain('Parador de Ejemplo');
        expect(all).toContain('26 de diciembre');
        expect(all).toContain('22:00');
        expect(all).toContain('La lista cierra a las 21:00');
        expect(all).toContain('3 personas');
        expect(all).toContain('2 horas');
        expect(all).not.toMatch(/\{\{|\}\}/);
    });

    it('confirmed: says the closing DAY when the offset crosses midnight', () => {
        const all = text({ ...base, closesDate: '2026-12-25', closesTime: '20:00' });
        expect(all).toContain('La lista cierra el');
        expect(all).toContain('25 de diciembre');
        expect(all).toContain('20:00');
    });

    it('confirmed: uses the singular for one person', () => {
        expect(text({ ...base, partySize: 1 })).toContain('para 1 persona.');
    });

    it('cancelled by the venue: names the venue and the event, never a door code', () => {
        const all = text({
            ...base,
            kind: 'CANCELLED_BY_VENUE',
            closesDate: null,
            closesTime: null,
            partySize: null
        });
        expect(all).toContain('Parador de Ejemplo canceló tu anotación');
        expect(all).not.toMatch(/\{\{|\}\}/);
    });

    it('cancelled by the guest: names the display name and party size', () => {
        const all = text({
            ...base,
            kind: 'CANCELLED_BY_GUEST',
            closesDate: null,
            closesTime: null,
            guestName: 'Mariana',
            partySize: 2
        });
        expect(all).toContain('Mariana canceló su anotación de 2 personas');
    });

    it.each([
        'CONFIRMED',
        'CANCELLED_BY_VENUE',
        'CANCELLED_BY_GUEST'
    ] as const)('%s: en and pt copy differ from the Spanish and carry no placeholder', (kind) => {
        const input: VenueGuestListMailCopyInput = {
            ...base,
            kind,
            guestName: kind === 'CANCELLED_BY_GUEST' ? 'Mariana' : null,
            closesDate: kind === 'CONFIRMED' ? '2026-12-26' : null,
            closesTime: kind === 'CONFIRMED' ? '21:00' : null,
            partySize: kind === 'CANCELLED_BY_VENUE' ? null : 2
        };
        const es = resolveVenueGuestListMailCopy({ ...input, locale: 'es' });
        for (const locale of ['en', 'pt'] as const) {
            const other = resolveVenueGuestListMailCopy({ ...input, locale });
            expect(other.subject).not.toBe(es.subject);
            expect(other.heading).not.toBe(es.heading);
            expect(other.cta).not.toBe(es.cta);
            expect(other.paragraphs.join(' ')).not.toMatch(/\{\{|\}\}/);
        }
    });
});
