import { formatDate, type Locale, pluralize, trans } from '@repo/i18n';
import type {
    VenueEventChangedCopy,
    VenueEventChangedCopyInput,
    VenueEventMailCopyResolver,
    VenueEventReminderCopy,
    VenueEventReminderCopyInput,
    VenueEventSchedule,
    VenueNewEventsDigestCopy,
    VenueNewEventsDigestCopyInput
} from '@repo/notifications';

/** Time zone every venue-event date is shown in (the market's). */
const MARKET_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/** Locale used when a payload carries one the copy does not know. */
const FALLBACK_LOCALE: Locale = 'es';

const PREFIX = 'notifications.venueEvents.';

/** Sunday 2024-01-07 at UTC noon; adding `weekday` days lands on that weekday. */
const SUNDAY_ANCHOR_UTC = Date.UTC(2024, 0, 7, 12);

function resolveLocale(locale: string): Locale {
    return Object.hasOwn(trans, locale) ? (locale as Locale) : FALLBACK_LOCALE;
}

function readCopy(locale: Locale, key: string): string {
    const value = trans[locale][`${PREFIX}${key}`];
    if (typeof value !== 'string') throw new Error(`Missing notification copy key: ${key}`);
    return value;
}

function interpolate(value: string, replacements: Readonly<Record<string, string>>): string {
    return value.replace(
        /\{\{(event|venue|date|start|end|weekday|when|count)\}\}/g,
        (placeholder, name: string) => replacements[name] ?? placeholder
    );
}

/** A venue calendar day (`YYYY-MM-DD`) read as UTC noon, so no zone moves it to a neighbour day. */
function dayAtNoon(day: string): Date {
    const [year = 0, month = 1, dayOfMonth = 1] = day.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, dayOfMonth, 12));
}

/** `viernes, 26 de diciembre` in the mail's locale, Argentina time. */
function formatLongDay(input: { readonly day: string; readonly locale: Locale }): string {
    return formatDate({
        date: dayAtNoon(input.day),
        locale: input.locale,
        options: {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            timeZone: MARKET_TIME_ZONE
        }
    });
}

function formatWeekday(input: { readonly weekday: number; readonly locale: Locale }): string {
    return formatDate({
        date: new Date(SUNDAY_ANCHOR_UTC + input.weekday * 86_400_000),
        locale: input.locale,
        options: { weekday: 'long', timeZone: MARKET_TIME_ZONE }
    });
}

/** "When" line of an event schedule: a dated one-off or a weekly one, with or without an end. */
function formatSchedule(input: {
    readonly schedule: VenueEventSchedule;
    readonly locale: Locale;
}): string {
    const { schedule, locale } = input;
    const replacements: Record<string, string> = {
        start: schedule.startTime,
        end: schedule.endTime ?? '',
        date: schedule.date ? formatLongDay({ day: schedule.date, locale }) : '',
        weekday:
            schedule.weekday === null ? '' : formatWeekday({ weekday: schedule.weekday, locale })
    };
    const shape = schedule.recurrence === 'weekly' ? 'weekly' : 'once';
    const key = `when.${shape}${schedule.endTime ? 'Range' : ''}`;
    return interpolate(readCopy(locale, key), replacements);
}

function resolveReminder(input: VenueEventReminderCopyInput): VenueEventReminderCopy {
    const locale = resolveLocale(input.locale);
    const t = (key: string, extra: Record<string, string> = {}) =>
        interpolate(readCopy(locale, key), {
            event: input.eventTitle,
            venue: input.venueName,
            date: formatLongDay({ day: input.occurrenceDate, locale }),
            start: input.startTime,
            end: input.endTime ?? '',
            ...extra
        });
    return {
        subject: t('reminder.subject'),
        preview: t('reminder.preview'),
        heading: t('reminder.heading'),
        body: t('reminder.body'),
        whenLine: t(input.endTime ? 'reminder.whenLineRange' : 'reminder.whenLine'),
        cta: t('reminder.cta'),
        ticketCta: t('reminder.ticketCta'),
        unsubscribe: t('reminder.unsubscribe'),
        footer: t('reminder.footer')
    };
}

function resolveDigest(input: VenueNewEventsDigestCopyInput): VenueNewEventsDigestCopy {
    const locale = resolveLocale(input.locale);
    const t = (key: string, params: Record<string, unknown> = {}) =>
        interpolate(
            readCopy(locale, key),
            Object.fromEntries(Object.entries(params).map(([name, value]) => [name, String(value)]))
        );
    const [onlyVenue, ...otherVenues] = input.venues;
    const subject =
        onlyVenue && otherVenues.length === 0
            ? t('digest.subjectOne', { venue: onlyVenue.venueName })
            : t('digest.subject');
    return {
        subject,
        preview: t('digest.preview'),
        heading: t('digest.heading'),
        intro: t('digest.intro'),
        venues: input.venues.map((venue) => ({
            heading: t('digest.venueHeading', { venue: venue.venueName }),
            events: venue.events.map((event) => ({
                title: event.title,
                whenLine: formatSchedule({ schedule: event.schedule, locale }),
                ticketCta: t('digest.ticketCta')
            })),
            more:
                venue.moreCount > 0
                    ? pluralize({ t, key: 'digest.more', count: venue.moreCount })
                    : null,
            cta: t('digest.cta'),
            unfollow: t('digest.unfollow', { venue: venue.venueName })
        })),
        manage: t('digest.manage'),
        footer: t('digest.footer')
    };
}

function resolveChanged(input: VenueEventChangedCopyInput): VenueEventChangedCopy {
    const locale = resolveLocale(input.locale);
    const afterWhen = formatSchedule({ schedule: input.after, locale });
    const beforeWhen = formatSchedule({ schedule: input.before, locale });
    const t = (key: string) =>
        interpolate(readCopy(locale, key), {
            event: input.eventTitle,
            venue: input.venueName,
            when: afterWhen,
            date: input.suspendedForDate
                ? formatLongDay({ day: input.suspendedForDate, locale })
                : ''
        });
    const paragraphs: string[] = [];
    if (input.kind === 'suspended') {
        paragraphs.push(t('changed.suspendedBody'));
        if (input.after.recurrence === 'weekly') paragraphs.push(t('changed.suspendedWeeklyNote'));
    } else if (input.kind === 'resumed') {
        paragraphs.push(t('changed.resumedBody'));
    } else {
        paragraphs.push(t('changed.rescheduledBody'));
    }
    const scheduleChanged = beforeWhen !== afterWhen;
    return {
        subject: t(`changed.subject.${input.kind}`),
        preview: t('changed.preview'),
        heading: t('changed.heading'),
        paragraphs,
        beforeAfter:
            scheduleChanged || input.kind === 'rescheduled'
                ? {
                      beforeLabel: t('changed.before'),
                      before: beforeWhen,
                      afterLabel: t('changed.after'),
                      after: afterWhen
                  }
                : null,
        cta: t('changed.cta'),
        rearmCta: t('changed.rearmCta'),
        rearmNote: t('changed.rearmNote'),
        unsubscribe: t('changed.unsubscribe'),
        footer: t('changed.footer')
    };
}

/**
 * Resolves the localized copy of the three venue-event mails (HOS-2267 reminder, HOS-2268
 * digest, HOS-2269 change notice) from `@repo/i18n`. Dates and hours are shown in Argentina
 * time; an unknown locale falls back to Spanish.
 */
export const resolveVenueEventMailCopy: VenueEventMailCopyResolver = {
    reminder: resolveReminder,
    digest: resolveDigest,
    changed: resolveChanged
};
