import type { EmailOutboxRow } from '@repo/db';
import { OutboxTemplateNotRegisteredError } from '@repo/notifications';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import enNotifications from '../../../../packages/i18n/src/locales/en/notifications.json';
import esNotifications from '../../../../packages/i18n/src/locales/es/notifications.json';
import ptNotifications from '../../../../packages/i18n/src/locales/pt/notifications.json';
import { buildOutboxSenderRender } from '../../src/cron/jobs/email-outbox-sender.job.js';
import { resolveVenueEventMailCopy } from '../../src/utils/venue-event-mail-copy.js';

const WEEKLY = {
    recurrence: 'weekly',
    date: null,
    weekday: 5,
    startTime: '22:00',
    endTime: null
} as const;
const ONCE = {
    recurrence: 'once',
    date: '2026-12-26',
    weekday: null,
    startTime: '21:00',
    endTime: '23:30'
} as const;

const reminder = {
    locale: 'es',
    venueName: 'Parador',
    eventTitle: 'Noche de música',
    occurrenceDate: '2026-12-26',
    startTime: '22:00',
    endTime: null
} as const;

describe('HOS-2267 venue event reminder copy', () => {
    it('shows the long date and the hour of the occurrence in Spanish', () => {
        // Arrange / Act
        const copy = resolveVenueEventMailCopy.reminder(reminder);
        // Assert
        expect(copy.whenLine).toBe('Es el sábado, 26 de diciembre a las 22:00.');
        expect(copy.subject).toBe('Recordatorio: Noche de música en Parador');
        expect(copy.ticketCta).toBe('Comprar entrada');
    });

    it('uses the range line when the event has an end', () => {
        const copy = resolveVenueEventMailCopy.reminder({ ...reminder, endTime: '01:00' });
        expect(copy.whenLine).toBe('Es el sábado, 26 de diciembre, de 22:00 a 01:00.');
    });

    it.each([
        ['en', 'It takes place on Saturday, December 26 at 22:00.'],
        ['pt', 'Acontece em sábado, 26 de dezembro às 22:00.']
    ] as const)('translates the %s mail instead of copying Spanish', (locale, whenLine) => {
        const copy = resolveVenueEventMailCopy.reminder({ ...reminder, locale });
        expect(copy.whenLine).toBe(whenLine);
        expect(copy.heading).not.toBe(resolveVenueEventMailCopy.reminder(reminder).heading);
    });

    it('falls back to Spanish for an unknown locale', () => {
        const copy = resolveVenueEventMailCopy.reminder({ ...reminder, locale: 'fr' as 'es' });
        expect(copy).toEqual(resolveVenueEventMailCopy.reminder(reminder));
    });
});

describe('HOS-2268 venue digest copy', () => {
    const venue = (moreCount: number) => ({
        venueName: 'Parador',
        moreCount,
        events: [
            { title: 'Noche', schedule: WEEKLY },
            { title: 'Feria', schedule: ONCE }
        ]
    });

    it('names the venue in the subject only when there is one', () => {
        expect(resolveVenueEventMailCopy.digest({ locale: 'es', venues: [venue(0)] }).subject).toBe(
            'Novedades de Parador'
        );
        expect(
            resolveVenueEventMailCopy.digest({ locale: 'es', venues: [venue(0), venue(0)] }).subject
        ).toBe('Novedades de los locales que seguís');
    });

    it('formats weekly and one-off schedules and the overflow line', () => {
        const copy = resolveVenueEventMailCopy.digest({
            locale: 'es',
            venues: [venue(1), venue(3)]
        });
        expect(copy.venues[0]?.events.map((event) => event.whenLine)).toEqual([
            'Cada semana, viernes a las 22:00',
            'sábado, 26 de diciembre, de 21:00 a 23:30'
        ]);
        expect(copy.venues[0]?.more).toBe('y 1 evento más');
        expect(copy.venues[1]?.more).toBe('y 3 eventos más');
        expect(copy.venues[0]?.unfollow).toBe('Dejar de seguir a Parador');
    });

    it('has no overflow line without extra events', () => {
        expect(
            resolveVenueEventMailCopy.digest({ locale: 'en', venues: [venue(0)] }).venues[0]?.more
        ).toBeNull();
    });
});

describe('HOS-2269 venue change copy', () => {
    const base = {
        locale: 'es',
        venueName: 'Parador',
        eventTitle: 'Noche',
        before: WEEKLY,
        after: { ...WEEKLY, startTime: '23:30' },
        suspendedForDate: null
    } as const;

    it('puts the new schedule in the rescheduled subject and shows before and after', () => {
        const copy = resolveVenueEventMailCopy.changed({ ...base, kind: 'rescheduled' });
        expect(copy.subject).toBe('Cambio en Noche: Cada semana, viernes a las 23:30');
        expect(copy.beforeAfter).toMatchObject({
            before: 'Cada semana, viernes a las 22:00',
            after: 'Cada semana, viernes a las 23:30'
        });
    });

    it('says the suspended date and that a weekly event comes back by itself', () => {
        const copy = resolveVenueEventMailCopy.changed({
            ...base,
            after: WEEKLY,
            kind: 'suspended',
            suspendedForDate: '2026-12-25'
        });
        expect(copy.subject).toBe('Se suspendió Noche');
        expect(copy.paragraphs[0]).toBe(
            'Parador suspendió Noche para el viernes, 25 de diciembre.'
        );
        expect(copy.paragraphs).toHaveLength(2);
        expect(copy.beforeAfter).toBeNull();
    });

    it('resumes in English without asking the owner-undecided "notify me again" question', () => {
        const copy = resolveVenueEventMailCopy.changed({
            ...base,
            locale: 'en',
            after: WEEKLY,
            kind: 'resumed'
        });
        expect(copy.subject).toBe('Noche is back on');
        expect(JSON.stringify(copy)).not.toMatch(/again|de nuevo/i);
    });
});

describe('venue event copy keys', () => {
    const leaves = (value: unknown, prefix = ''): string[] =>
        typeof value === 'object' && value !== null
            ? Object.entries(value).flatMap(([key, child]) => leaves(child, `${prefix}${key}.`))
            : [prefix.slice(0, -1)];

    it('has the same keys in es, en and pt', () => {
        const es = leaves(esNotifications.venueEvents).sort();
        expect(es.length).toBeGreaterThan(30);
        expect(leaves(enNotifications.venueEvents).sort()).toEqual(es);
        expect(leaves(ptNotifications.venueEvents).sort()).toEqual(es);
    });
});

describe('production sender registry', () => {
    const render = buildOutboxSenderRender({
        siteUrl: 'https://hospeda.test',
        apiUrl: 'https://api.hospeda.test'
    });
    const row = (template: string, payload: Record<string, unknown>): EmailOutboxRow =>
        ({ id: 'o1', template, payload, recipientEmail: 'a@example.test' }) as EmailOutboxRow;

    it.each([
        [
            'venue_event_reminder',
            {
                ...reminder,
                venueSlug: 'parador',
                ticketUrl: 'https://t.test/x',
                unsubscribeToken: 'T1'
            },
            'Comprar entrada'
        ],
        [
            'venue_new_events_digest',
            {
                locale: 'es',
                manageUrl: 'https://hospeda.test/es/mi-cuenta/',
                venues: [
                    {
                        venueName: 'Parador',
                        venueSlug: 'parador',
                        followToken: 'T2',
                        moreCount: 0,
                        events: [{ title: 'Noche', ...WEEKLY, ticketUrl: null }]
                    }
                ]
            },
            'Dejar de seguir a Parador'
        ],
        [
            'venue_event_changed',
            {
                locale: 'es',
                venueName: 'Parador',
                venueSlug: 'parador',
                eventTitle: 'Noche',
                kind: 'resumed',
                before: WEEKLY,
                after: WEEKLY,
                suspendedForDate: null,
                unsubscribeToken: 'T3'
            },
            'reanudó'
        ]
    ])('renders %s through the production sender with its unsubscribe link', async (template, payload, phrase) => {
        const result = await render({ row: row(template, payload) });
        const markup = renderToStaticMarkup(result.react);
        expect(markup).toContain(phrase);
        expect(markup).toContain(
            'https://api.hospeda.test/api/v1/public/venue-notifications/unsubscribe?token=T'
        );
    });

    it('still rejects an unregistered template', async () => {
        await expect(render({ row: row('venue_event_unknown', {}) })).rejects.toBeInstanceOf(
            OutboxTemplateNotRegisteredError
        );
    });
});

describe('HOS-2267 OQ-6 re-arm button copy of the change mail', () => {
    const changed = {
        venueName: 'Parador',
        eventTitle: 'Noche de música',
        kind: 'suspended',
        before: WEEKLY,
        after: WEEKLY,
        suspendedForDate: '2026-12-25'
    } as const;

    it.each([
        ['es', 'Avisame para la próxima fecha'],
        ['en', 'Notify me for the next date'],
        ['pt', 'Me avise na próxima data']
    ] as const)('writes the %s label and a note, never the Spanish one for en and pt', (locale, label) => {
        const copy = resolveVenueEventMailCopy.changed({ ...changed, locale });

        expect(copy.rearmCta).toBe(label);
        expect(copy.rearmNote.length).toBeGreaterThan(10);
        if (locale !== 'es') {
            expect(copy.rearmNote).not.toBe(
                resolveVenueEventMailCopy.changed({ ...changed, locale: 'es' }).rearmNote
            );
        }
    });
});
