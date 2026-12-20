import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NOTIFICATION_CATEGORY_MAP } from '../../../src/config/notification-categories.js';
import { createOutboxOptOutReader } from '../../../src/services/outbox/email-outbox-delivery.service.js';
import {
    classifyOutboxTemplate,
    evaluateOutboxSuppression
} from '../../../src/services/outbox/email-outbox-suppression.js';
import {
    buildVenueUnsubscribeUrl,
    createVenueEventRenderers,
    type VenueEventChangedPayload,
    type VenueEventMailCopyResolver,
    type VenueEventReminderPayload,
    type VenueNewEventsDigestPayload
} from '../../../src/services/outbox/venue-event-renderers.js';
import { NotificationCategory, NotificationType } from '../../../src/types/notification.types.js';
import { row } from './outbox-batch.harness.js';

const REMINDER = NotificationType.VENUE_EVENT_REMINDER;
const DIGEST = NotificationType.VENUE_NEW_EVENTS_DIGEST;
const CHANGED = NotificationType.VENUE_EVENT_CHANGED;

const WEEKLY = {
    recurrence: 'weekly',
    date: null,
    weekday: 5,
    startTime: '22:00',
    endTime: null
} as const;

const resolveCopy: VenueEventMailCopyResolver = {
    reminder: vi.fn((input) => ({
        subject: `S ${input.locale} ${input.eventTitle}`,
        preview: 'Preview',
        heading: 'Reminder heading',
        body: 'Reminder body',
        whenLine: `When ${input.occurrenceDate} ${input.startTime}`,
        cta: 'See event',
        ticketCta: 'Buy ticket',
        unsubscribe: 'Stop reminders',
        footer: 'Reminder footer'
    })),
    digest: vi.fn((input) => ({
        subject: `Digest ${input.venues.length}`,
        preview: 'Preview',
        heading: 'Digest heading',
        intro: 'Digest intro',
        venues: input.venues.map((venue) => ({
            heading: `Venue ${venue.venueName}`,
            events: venue.events.map((event) => ({
                title: event.title,
                whenLine: `At ${event.schedule.startTime}`,
                ticketCta: 'Buy ticket'
            })),
            more: venue.moreCount > 0 ? `and ${venue.moreCount} more` : null,
            cta: 'See all',
            unfollow: `Unfollow ${venue.venueName}`
        })),
        manage: 'Manage notices',
        footer: 'Digest footer'
    })),
    changed: vi.fn((input) => ({
        subject: `Changed ${input.kind}`,
        preview: 'Preview',
        heading: 'Changed heading',
        paragraphs: [`Kind ${input.kind}`],
        beforeAfter: { beforeLabel: 'Before:', before: 'old', afterLabel: 'Now:', after: 'new' },
        cta: 'See event',
        rearmCta: 'Notify me next date',
        rearmNote: 'No answer means no',
        unsubscribe: 'Stop notices',
        footer: 'Changed footer'
    }))
};

const renderers = createVenueEventRenderers({
    siteUrl: 'https://hospeda.test/',
    apiUrl: 'https://api.hospeda.test/',
    resolveCopy
});

const reminderPayload: VenueEventReminderPayload = {
    locale: 'es',
    venueName: 'Parador',
    venueSlug: 'parador-uno',
    eventTitle: 'Noche de música',
    occurrenceDate: '2026-12-26',
    startTime: '22:00',
    endTime: null,
    ticketUrl: null,
    unsubscribeToken: 'tok-event'
};

const digestPayload: VenueNewEventsDigestPayload = {
    locale: 'en',
    manageUrl: 'https://hospeda.test/en/mi-cuenta/avisos/',
    venues: [
        {
            venueName: 'Parador',
            venueSlug: 'parador-uno',
            followToken: 'tok-follow-a',
            moreCount: 2,
            events: [
                { title: 'Noche', ...WEEKLY, ticketUrl: 'https://tickets.test/a' },
                {
                    title: 'Feria',
                    recurrence: 'once',
                    date: '2026-12-27',
                    weekday: null,
                    startTime: '20:00',
                    endTime: null,
                    ticketUrl: null
                }
            ]
        },
        {
            venueName: 'Bodegón',
            venueSlug: 'bodegon',
            followToken: 'tok-follow-b',
            moreCount: 0,
            events: [{ title: 'Cata', ...WEEKLY, ticketUrl: null }]
        }
    ]
};

const changedPayload: VenueEventChangedPayload = {
    locale: 'pt',
    venueName: 'Parador',
    venueSlug: 'parador-uno',
    eventTitle: 'Noite',
    kind: 'rescheduled',
    before: WEEKLY,
    after: { ...WEEKLY, startTime: '23:00' },
    suspendedForDate: null,
    unsubscribeToken: 'tok-changed'
};

function render(template: string, payload: unknown) {
    const renderer = renderers[template];
    if (!renderer) throw new Error(`No renderer for ${template}`);
    const result = renderer({
        row: row({ template, payload: payload as Record<string, unknown> })
    });
    return result as { subject: string; react: Parameters<typeof renderToStaticMarkup>[0] };
}

function html(template: string, payload: unknown): string {
    return renderToStaticMarkup(render(template, payload).react);
}

const UNSUB = 'https://api.hospeda.test/api/v1/public/venue-notifications/unsubscribe';

describe('venue event renderers registry', () => {
    it('registers exactly the three NotificationType template ids', () => {
        expect(Object.keys(renderers).sort()).toEqual(
            ['venue_event_changed', 'venue_event_reminder', 'venue_new_events_digest'].sort()
        );
    });
});

describe('venue event reminder renderer', () => {
    it.each(['es', 'en', 'pt'] as const)('renders %s with the locale-aware links', (locale) => {
        const markup = html(REMINDER, { ...reminderPayload, locale });
        expect(markup).toContain('Reminder heading');
        expect(markup).toContain(
            `href="https://hospeda.test/${locale}/comer-y-salir/parador-uno#venue-venue-events"`
        );
        expect(markup).toContain(`href="${UNSUB}?token=tok-event&amp;locale=${locale}"`);
        expect(render(REMINDER, { ...reminderPayload, locale }).subject).toBe(
            `S ${locale} Noche de música`
        );
    });

    it('renders the buy-ticket button only when there is a ticket url', () => {
        const withTicket = html(REMINDER, {
            ...reminderPayload,
            ticketUrl: 'https://tickets.test/x'
        });
        const without = html(REMINDER, reminderPayload);
        expect(withTicket).toContain('href="https://tickets.test/x"');
        expect(withTicket).toContain('Buy ticket');
        expect(without).not.toContain('Buy ticket');
    });

    it('always renders the one-click unsubscribe link', () => {
        const markup = html(REMINDER, reminderPayload);
        expect(markup).toContain('Stop reminders');
        expect(markup).toContain(UNSUB);
    });

    it.each([
        ['an unknown locale', { locale: 'fr' }],
        ['a missing token', { unsubscribeToken: undefined }],
        ['a javascript ticket url', { ticketUrl: 'javascript:alert(1)' }],
        ['a malformed date', { occurrenceDate: '26/12/2026' }],
        ['an unknown field', { extra: 1 }]
    ])('rejects %s', (_name, override) => {
        expect(() => render(REMINDER, { ...reminderPayload, ...override })).toThrow(TypeError);
    });
});

describe('venue new events digest renderer', () => {
    it('renders one unfollow link per venue, each with its own follow token', () => {
        const markup = html(DIGEST, digestPayload);
        expect(markup).toContain('Unfollow Parador');
        expect(markup).toContain('Unfollow Bodegón');
        expect(markup).toContain(`href="${UNSUB}?token=tok-follow-a&amp;locale=en"`);
        expect(markup).toContain(`href="${UNSUB}?token=tok-follow-b&amp;locale=en"`);
        expect(markup.match(new RegExp(UNSUB.replaceAll('/', '\\/'), 'g'))).toHaveLength(2);
    });

    it('renders the "and N more" line only for a venue with overflow', () => {
        const markup = html(DIGEST, digestPayload);
        expect(markup).toContain('and 2 more');
        expect(markup.match(/ more/g)).toHaveLength(1);
    });

    it('renders ticket links only for events that have one, and the manage link', () => {
        const markup = html(DIGEST, digestPayload);
        expect(markup).toContain('href="https://tickets.test/a"');
        expect(markup.match(/Buy ticket/g)).toHaveLength(1);
        expect(markup).toContain('href="https://hospeda.test/en/mi-cuenta/avisos/"');
    });

    it('links each venue block to its own page', () => {
        const markup = html(DIGEST, digestPayload);
        expect(markup).toContain(
            'href="https://hospeda.test/en/comer-y-salir/parador-uno#venue-venue-events"'
        );
        expect(markup).toContain(
            'href="https://hospeda.test/en/comer-y-salir/bodegon#venue-venue-events"'
        );
    });

    it('fails when the digest renders a venue without its unfollow link (AC-14)', () => {
        const markup = html(DIGEST, digestPayload);
        for (const venue of digestPayload.venues) {
            expect(markup, `no unfollow link for ${venue.venueName}`).toContain(
                `token=${venue.followToken}`
            );
        }
    });

    it.each([
        ['no venues', { venues: [] }],
        ['a venue without events', { venues: [{ ...digestPayload.venues[0], events: [] }] }],
        [
            'a weekly event without weekday',
            {
                venues: [
                    {
                        ...digestPayload.venues[0],
                        events: [{ title: 'x', ...WEEKLY, weekday: null, ticketUrl: null }]
                    }
                ]
            }
        ],
        ['a relative manage url', { manageUrl: '/es/mi-cuenta/' }]
    ])('rejects %s', (_name, override) => {
        expect(() => render(DIGEST, { ...digestPayload, ...override })).toThrow(TypeError);
    });
});

describe('venue event changed renderer', () => {
    it.each([
        'rescheduled',
        'resumed'
    ] as const)('renders the %s kind with its unsubscribe link', (kind) => {
        const markup = html(CHANGED, { ...changedPayload, kind });
        expect(markup).toContain(`Kind ${kind}`);
        expect(markup).toContain('Before:');
        expect(markup).toContain(`href="${UNSUB}?token=tok-changed&amp;locale=pt"`);
        expect(markup).toContain(
            'href="https://hospeda.test/pt/comer-y-salir/parador-uno#venue-venue-events"'
        );
    });

    it('renders a suspension that carries its date', () => {
        const markup = html(CHANGED, {
            ...changedPayload,
            kind: 'suspended',
            suspendedForDate: '2026-12-25'
        });
        expect(markup).toContain('Kind suspended');
        expect(resolveCopy.changed).toHaveBeenLastCalledWith(
            expect.objectContaining({ kind: 'suspended', suspendedForDate: '2026-12-25' })
        );
    });

    it('adds the «next date» button only when the payload carries a re-arm token (HOS-2267 OQ-6)', () => {
        const withToken = html(CHANGED, {
            ...changedPayload,
            kind: 'suspended',
            suspendedForDate: '2026-12-25',
            rearmToken: 'tok-rearm'
        });
        const without = html(CHANGED, {
            ...changedPayload,
            kind: 'suspended',
            suspendedForDate: '2026-12-25'
        });

        expect(withToken).toContain(
            'href="https://api.hospeda.test/api/v1/public/venue-notifications/rearm?token=tok-rearm&amp;locale=pt"'
        );
        expect(withToken).toContain('Notify me next date');
        expect(withToken).toContain('No answer means no');
        expect(without).not.toContain('venue-notifications/rearm');
        expect(without).not.toContain('Notify me next date');
    });

    it('omits the before/after block when the copy has none', () => {
        vi.mocked(resolveCopy.changed).mockReturnValueOnce({
            subject: 's',
            preview: 'p',
            heading: 'h',
            paragraphs: ['x'],
            beforeAfter: null,
            cta: 'c',
            rearmCta: 'r',
            rearmNote: 'n',
            unsubscribe: 'Stop notices',
            footer: 'f'
        });
        expect(html(CHANGED, changedPayload)).not.toContain('Before:');
    });

    it.each([
        ['a suspension without its date', { kind: 'suspended', suspendedForDate: null }],
        ['an unknown kind', { kind: 'cancelled' }],
        ['a once schedule without date', { before: { ...WEEKLY, recurrence: 'once' } }]
    ])('rejects %s', (_name, override) => {
        expect(() => render(CHANGED, { ...changedPayload, ...override })).toThrow(TypeError);
    });
});

describe('buildVenueUnsubscribeUrl', () => {
    it('encodes the token and ignores a trailing slash of the api url', () => {
        expect(
            buildVenueUnsubscribeUrl({ apiUrl: 'https://api.test/', token: 'a b&c', locale: 'es' })
        ).toBe(
            `https://api.test/api/v1/public/venue-notifications/unsubscribe?token=a+b%26c&locale=es`
        );
    });

    it('falls back to the site url when no api url is given', () => {
        const fallback = createVenueEventRenderers({ siteUrl: 'https://site.test', resolveCopy });
        const result = fallback[REMINDER]?.({
            row: row({ template: REMINDER, payload: { ...reminderPayload } })
        });
        expect(
            renderToStaticMarkup(
                (result as { react: Parameters<typeof renderToStaticMarkup>[0] }).react
            )
        ).toContain(
            'https://site.test/api/v1/public/venue-notifications/unsubscribe?token=tok-event'
        );
    });
});

describe('venue event notices category and outbox class', () => {
    it.each([
        REMINDER,
        DIGEST,
        CHANGED
    ])('%s is a REMINDER that the outbox treats as transactional', (template) => {
        expect(NOTIFICATION_CATEGORY_MAP[template]).toBe(NotificationCategory.REMINDER);
        expect(classifyOutboxTemplate({ template }).emailClass).toBe('transactional');
    });

    it.each([
        REMINDER,
        DIGEST,
        CHANGED
    ])('%s is delivered despite an opt-out and the daily cap', (template) => {
        const decision = evaluateOutboxSuppression({
            emailClass: classifyOutboxTemplate({ template }).emailClass,
            hasHardBounce: false,
            accountDeletedAt: null,
            enqueuedAt: new Date('2026-12-01T12:00:00Z'),
            optedOut: true,
            commercialSentInWindow: 99,
            dailyCap: 1
        });
        expect(decision).toEqual({ suppressed: false });
    });

    it.each([
        REMINDER,
        DIGEST,
        CHANGED
    ])('the opt-out reader recognises %s as a known type', async (template) => {
        const shouldSendNotification = vi.fn().mockResolvedValue(false);
        const read = createOutboxOptOutReader({ preferenceService: { shouldSendNotification } });
        await expect(read({ userId: 'u1', template })).resolves.toBe(true);
        expect(shouldSendNotification).toHaveBeenCalledWith('u1', template);
    });
});
