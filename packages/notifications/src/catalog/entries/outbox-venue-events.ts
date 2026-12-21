/**
 * Catalog entries of the venue-event outbox mails (`createVenueEventRenderers`): the
 * reminder before an event (HOS-2267), the digest of new events of the followed venues
 * (HOS-2268) and the change notice (HOS-2269).
 *
 * The keys are the `NotificationType` values the outbox reuses, so the catalog keys are
 * `outbox.venue_event_reminder`, `outbox.venue_new_events_digest` and
 * `outbox.venue_event_changed`.
 *
 * @module catalog/entries/outbox-venue-events
 */

import { defineOutboxEntry } from '../define-entry.js';
import type { EmailCatalogEntry } from '../types.js';

const TOKEN = 'token-de-ejemplo-123';

const WEEKLY = {
    recurrence: 'weekly',
    date: null,
    weekday: 5,
    startTime: '22:00',
    endTime: '02:00'
} as const;

const ONCE = {
    recurrence: 'once',
    date: '2026-12-26',
    weekday: null,
    startTime: '21:00',
    endTime: null
} as const;

const REMINDER = {
    venueName: 'Parador de Ejemplo',
    venueSlug: 'parador-de-ejemplo',
    eventTitle: 'Noche de música en vivo',
    occurrenceDate: '2026-12-26',
    startTime: '22:00',
    endTime: '01:00',
    unsubscribeToken: TOKEN
} as const;

const CHANGED = {
    venueName: 'Parador de Ejemplo',
    venueSlug: 'parador-de-ejemplo',
    eventTitle: 'Noche de música en vivo',
    unsubscribeToken: TOKEN
} as const;

const DIGEST_VENUE = {
    venueName: 'Parador de Ejemplo',
    venueSlug: 'parador-de-ejemplo',
    followToken: TOKEN,
    moreCount: 0,
    events: [
        {
            title: 'Noche de música en vivo',
            ...WEEKLY,
            ticketUrl: 'https://entradas.example/noche'
        },
        { title: 'Feria de sabores', ...ONCE, ticketUrl: null }
    ]
} as const;

/** The venue-event mails. */
export const OUTBOX_VENUE_EVENTS_ENTRIES: readonly EmailCatalogEntry[] = [
    defineOutboxEntry({
        template: 'venue_event_reminder',
        name: 'Recordatorio de un evento de un local',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es-ticket',
                label: 'Recordatorio con entradas (español)',
                input: {
                    payload: {
                        ...REMINDER,
                        locale: 'es',
                        ticketUrl: 'https://entradas.example/noche'
                    }
                }
            },
            {
                id: 'en-no-ticket',
                locale: 'en',
                label: 'Recordatorio sin entradas (inglés)',
                input: { payload: { ...REMINDER, locale: 'en', ticketUrl: null } }
            },
            {
                id: 'pt-ticket',
                locale: 'pt',
                label: 'Recordatorio con entradas (portugués)',
                input: {
                    payload: {
                        ...REMINDER,
                        locale: 'pt',
                        ticketUrl: 'https://entradas.example/noche'
                    }
                }
            }
        ]
    }),
    defineOutboxEntry({
        template: 'venue_new_events_digest',
        name: 'Eventos nuevos de los locales que seguís',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es-one-venue',
                label: 'Un local, dos eventos (español)',
                input: {
                    payload: {
                        locale: 'es',
                        manageUrl: 'https://hospeda.com.ar/es/mi-cuenta/avisos/',
                        venues: [DIGEST_VENUE]
                    }
                }
            },
            {
                id: 'en-two-venues-more',
                locale: 'en',
                label: 'Dos locales, con "y N más" (inglés)',
                input: {
                    payload: {
                        locale: 'en',
                        manageUrl: 'https://hospeda.com.ar/en/mi-cuenta/avisos/',
                        venues: [
                            { ...DIGEST_VENUE, moreCount: 3 },
                            {
                                ...DIGEST_VENUE,
                                venueName: 'Bodegón del Puerto',
                                venueSlug: 'bodegon-del-puerto',
                                events: [DIGEST_VENUE.events[1]]
                            }
                        ]
                    }
                }
            },
            {
                id: 'pt-one-venue',
                locale: 'pt',
                label: 'Un local, dos eventos (portugués)',
                input: {
                    payload: {
                        locale: 'pt',
                        manageUrl: 'https://hospeda.com.ar/pt/mi-cuenta/avisos/',
                        venues: [DIGEST_VENUE]
                    }
                }
            }
        ]
    }),
    defineOutboxEntry({
        template: 'venue_event_changed',
        name: 'Cambio o suspensión de un evento de un local',
        domain: 'listing',
        audience: 'user',
        scenarios: [
            {
                id: 'es-rescheduled',
                label: 'Cambio de horario (español)',
                input: {
                    payload: {
                        ...CHANGED,
                        locale: 'es',
                        kind: 'rescheduled',
                        before: WEEKLY,
                        after: { ...WEEKLY, startTime: '23:30' },
                        suspendedForDate: null
                    }
                }
            },
            {
                id: 'en-suspended',
                locale: 'en',
                label: 'Suspensión de la próxima fecha de un semanal (inglés)',
                input: {
                    payload: {
                        ...CHANGED,
                        locale: 'en',
                        kind: 'suspended',
                        before: WEEKLY,
                        after: WEEKLY,
                        suspendedForDate: '2026-12-25',
                        rearmToken: TOKEN
                    }
                }
            },
            {
                id: 'pt-resumed',
                locale: 'pt',
                label: 'Evento reanudado (portugués)',
                input: {
                    payload: {
                        ...CHANGED,
                        locale: 'pt',
                        kind: 'resumed',
                        before: ONCE,
                        after: ONCE,
                        suspendedForDate: null
                    }
                }
            }
        ]
    })
];
