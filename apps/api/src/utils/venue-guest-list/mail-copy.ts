import { formatDate, type Locale, pluralize, trans } from '@repo/i18n';
import type {
    VenueGuestListMailCopy,
    VenueGuestListMailCopyInput,
    VenueGuestListMailCopyResolver
} from '@repo/notifications';
import { VENUE_GUEST_LIST_CANCEL_CUTOFF_MINUTES } from '@repo/schemas';

function readCopy(locale: Locale, key: string): string {
    const value = trans[locale][`notifications.venueGuestList.${key}`];
    if (typeof value !== 'string') throw new Error(`Missing notification copy key: ${key}`);
    return value;
}

function interpolate(value: string, replacements: Readonly<Record<string, string>>): string {
    return value.replace(
        /\{\{(event|venue|date|start|closesDate|closesTime|guest|count)\}\}/g,
        (placeholder, name: string) => replacements[name] ?? placeholder
    );
}

/**
 * A venue calendar day (`YYYY-MM-DD`) as a weekday and date in the mail's locale. The day is read
 * as UTC noon and formatted in UTC, so no zone can move it to the neighbouring day.
 */
function formatVenueDay(input: { readonly day: string; readonly locale: Locale }): string {
    const [year = 0, month = 1, dayOfMonth = 1] = input.day.split('-').map(Number);
    return formatDate({
        date: new Date(Date.UTC(year, month - 1, dayOfMonth, 12)),
        locale: input.locale,
        options: { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }
    });
}

/**
 * Resolves the three guest-list mails (HOS-2274): the sign-up confirmation (event, date, closing
 * time, party size and the cancellation window; the door code is laid out by the template), the
 * cancellation the venue makes (to the tourist) and the cancellation the guest makes (to the venue
 * owner, which names the display name and the party size only).
 *
 * @param input - Locale, kind and the facts the copy names
 * @returns The localized subject, preview, heading, paragraphs and call to action
 */
export const resolveVenueGuestListMailCopy: VenueGuestListMailCopyResolver = (
    input: VenueGuestListMailCopyInput
): VenueGuestListMailCopy => {
    const { locale } = input;
    const replacements: Record<string, string> = {
        event: input.eventTitle,
        venue: input.venueName,
        date: formatVenueDay({ day: input.occurrenceDate, locale }),
        start: input.startTime,
        closesDate: input.closesDate ? formatVenueDay({ day: input.closesDate, locale }) : '',
        closesTime: input.closesTime ?? '',
        guest: input.guestName ?? ''
    };
    const t = (key: string, params?: Record<string, unknown>) =>
        interpolate(readCopy(locale, key), {
            ...replacements,
            ...Object.fromEntries(Object.entries(params ?? {}).map(([k, v]) => [k, String(v)]))
        });
    const plural = (key: string, count: number) => pluralize({ t, key, count });

    if (input.kind === 'CONFIRMED') {
        const closesOnEventDay = input.closesDate === input.occurrenceDate;
        const heading = t('confirmedHeading');
        return {
            subject: t('confirmedSubject'),
            preview: heading,
            heading,
            paragraphs: [
                t('confirmedIntro'),
                t('confirmedWhen'),
                plural('confirmedParty', input.partySize ?? 1),
                t(closesOnEventDay ? 'confirmedCloses' : 'confirmedClosesEarlier'),
                plural(
                    'confirmedCancel',
                    Math.max(1, Math.round(VENUE_GUEST_LIST_CANCEL_CUTOFF_MINUTES / 60))
                ),
                t('confirmedCode')
            ],
            cta: t('confirmedCta')
        };
    }
    if (input.kind === 'CANCELLED_BY_VENUE') {
        const heading = t('cancelledByVenueHeading');
        return {
            subject: t('cancelledByVenueSubject'),
            preview: heading,
            heading,
            paragraphs: [
                t('cancelledByVenueIntro'),
                t('cancelledByVenueDetail'),
                t('cancelledByVenueClosing')
            ],
            cta: t('cancelledByVenueCta')
        };
    }
    const heading = t('cancelledByGuestHeading');
    return {
        subject: t('cancelledByGuestSubject'),
        preview: heading,
        heading,
        paragraphs: [
            plural('cancelledByGuestIntro', input.partySize ?? 1),
            t('cancelledByGuestDetail')
        ],
        cta: t('cancelledByGuestCta')
    };
};
