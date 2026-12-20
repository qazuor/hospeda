/**
 * Catalog entries of the venue guest-list outbox mails (`createVenueGuestListRenderers`,
 * HOS-2274): the sign-up confirmation and the cancellation by the venue (both to the tourist),
 * and the cancellation by the guest (to the venue owner).
 *
 * @module catalog/entries/outbox-venue-guest-list
 */

import { defineOutboxEntry } from '../define-entry.js';
import type { EmailCatalogEntry } from '../types.js';

const ENTRY_ID = '00000000-0000-4000-8000-000000000501';

const EVENT = {
    entryId: ENTRY_ID,
    eventTitle: 'Noche de música en vivo',
    venueName: 'Parador de Ejemplo',
    occurrenceDate: '2026-12-26',
    startTime: '22:00'
} as const;

/** The venue guest-list mails. */
export const OUTBOX_VENUE_GUEST_LIST_ENTRIES: readonly EmailCatalogEntry[] = [
    defineOutboxEntry({
        template: 'venue.guest-list-confirmed',
        name: 'Anotación confirmada en la lista de un evento',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Anotación confirmada (español)',
                input: {
                    payload: {
                        ...EVENT,
                        locale: 'es',
                        closesDate: '2026-12-26',
                        closesTime: '21:00',
                        partySize: 3,
                        shortCode: 'K7M4Q2'
                    }
                }
            },
            {
                id: 'en',
                locale: 'en',
                label: 'Anotación confirmada, una persona (inglés)',
                input: {
                    payload: {
                        ...EVENT,
                        locale: 'en',
                        closesDate: '2026-12-26',
                        closesTime: '21:00',
                        partySize: 1,
                        shortCode: 'K7M4Q2'
                    }
                }
            },
            {
                id: 'pt-closes-day-before',
                locale: 'pt',
                label: 'Anotación confirmada, la lista cierra el día anterior (portugués)',
                input: {
                    payload: {
                        ...EVENT,
                        locale: 'pt',
                        closesDate: '2026-12-25',
                        closesTime: '20:00',
                        partySize: 2,
                        shortCode: 'K7M4Q2'
                    }
                }
            }
        ]
    }),
    defineOutboxEntry({
        template: 'venue.guest-list-cancelled-by-venue',
        name: 'El local canceló tu anotación',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Cancelada por el local (español)',
                input: { payload: { ...EVENT, locale: 'es' } }
            },
            {
                id: 'pt',
                locale: 'pt',
                label: 'Cancelada por el local (portugués)',
                input: { payload: { ...EVENT, locale: 'pt' } }
            }
        ]
    }),
    defineOutboxEntry({
        template: 'venue.guest-list-cancelled-by-guest',
        name: 'Un invitado canceló su anotación',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es-several',
                label: 'Cancelada por un invitado, varias personas (español)',
                input: {
                    payload: { ...EVENT, locale: 'es', guestName: 'Mariana', partySize: 3 }
                }
            },
            {
                id: 'en-single',
                locale: 'en',
                label: 'Cancelada por un invitado, una persona (inglés)',
                input: {
                    payload: { ...EVENT, locale: 'en', guestName: 'Mariana', partySize: 1 }
                }
            }
        ]
    })
];
