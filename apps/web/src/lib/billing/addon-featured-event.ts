/**
 * @file addon-featured-event.ts
 * @description Pure decisions of the "featured event" add-on purchase step (HOS-2288): which
 * offers need an event, which of the venue's events may be chosen, and how an event reads to the
 * owner (its title and when, never its id).
 *
 * @module lib/billing/addon-featured-event
 */
import { buildPortalUrl } from '@repo/portal-routes';
import { EntitlementKeyEnum } from '@repo/schemas';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';

/** Placeholder origin: only the path of the built URL is kept (same trick as the help tokens). */
const PATH_ONLY_ORIGIN = 'http://hospeda.invalid';

/** One event of the venue's agenda, as the purchase step needs it. */
export interface AddonEventChoice {
    readonly id: string;
    readonly title: string;
    readonly recurrence: 'once' | 'weekly';
    /** `YYYY-MM-DD`, set for a one-off event. */
    readonly date: string | null;
    /** `0` (Sunday) to `6` (Saturday), set for a weekly event. */
    readonly weekday: number | null;
}

/** A row of `GET /api/v1/protected/venues/:id/events`, as far as this step reads it. */
export interface AddonEventRow extends AddonEventChoice {
    readonly isActive: boolean;
    readonly isPast?: boolean;
    /**
     * Whether the event already holds a live paid boost. The protected agenda read does not
     * carry it yet (HOS-2288 phase 4 open question); when it does, the event is left out.
     */
    readonly isBoosted?: boolean;
}

/**
 * Whether an offer features one event of the venue, so its purchase needs the event step.
 *
 * @param input.offer - The offer, as far as its granted keys.
 * @returns True when it grants `featured_event`.
 */
export function isFeaturedEventOffer(input: {
    readonly offer: { readonly grantedKeys: readonly string[] };
}): boolean {
    return input.offer.grantedKeys.includes(EntitlementKeyEnum.FEATURED_EVENT);
}

/**
 * The events an owner may choose: active, not a one-off already past (the server decides that
 * in the venue's zone) and not already boosted when that is known. The API refuses the rest.
 *
 * @param input.rows - The agenda rows.
 * @returns The choosable events, in agenda order.
 */
export function eligibleAddonEvents(input: {
    readonly rows: readonly AddonEventRow[];
}): readonly AddonEventChoice[] {
    return input.rows
        .filter((row) => row.isActive && row.isPast !== true && row.isBoosted !== true)
        .map(({ id, title, recurrence, date, weekday }) => ({
            id,
            title,
            recurrence,
            date,
            weekday
        }));
}

/** The localized weekday name; `0` is Sunday. */
function weekdayName(input: { readonly weekday: number; readonly locale: SupportedLocale }) {
    // 2023-01-01 was a Sunday; read in UTC so the zone cannot move the day.
    const day = new Date(Date.UTC(2023, 0, 1 + input.weekday));
    return formatDate({
        date: day,
        locale: input.locale,
        options: { weekday: 'long', timeZone: 'UTC' }
    });
}

/**
 * When an event happens, for people: the day of a one-off event, "Every <weekday>" for a weekly
 * one.
 *
 * @param input.event - The event.
 * @param input.locale - The page locale.
 * @param input.t - Translator.
 * @returns The text.
 */
export function describeAddonEventWhen(input: {
    readonly event: AddonEventChoice;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): string {
    const { event, locale, t } = input;
    if (event.recurrence === 'weekly' && event.weekday !== null)
        return t('billing.addonPurchase.event.weekly', undefined, {
            weekday: weekdayName({ weekday: event.weekday, locale })
        });
    if (event.date) {
        // Parsed by hand: `new Date('YYYY-MM-DD')` is UTC midnight and shows the day before.
        const day = new Date(
            Number(event.date.slice(0, 4)),
            Number(event.date.slice(5, 7)) - 1,
            Number(event.date.slice(8, 10))
        );
        return formatDate({
            date: day,
            locale,
            options: { day: 'numeric', month: 'long', year: 'numeric' }
        });
    }
    return '';
}

/**
 * The in-app path of the venue's agenda editor, from the portal route map.
 *
 * @param input.listingId - The venue id.
 * @param input.locale - The page locale.
 * @returns A locale-prefixed path ending in `/editar/eventos/`.
 */
export function featuredEventEditorPath(input: {
    readonly listingId: string;
    readonly locale: SupportedLocale;
}): string {
    const url = buildPortalUrl({
        destination: {
            kind: 'listingEditor',
            vertical: 'venue',
            id: input.listingId,
            section: 'venueEvents'
        },
        locale: input.locale,
        siteUrl: PATH_ONLY_ORIGIN
    });
    return new URL(url).pathname;
}
