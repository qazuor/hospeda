import { z } from 'zod';
import type { SupportedLocale } from '../i18n';
import { createTranslations, toRegionalLocaleTag } from '../i18n';

/**
 * Optional booking fields; supplying a guest count also requires the listing capacity. A complex or
 * hotel (HOS-55) has no such limit: it passes `units` instead, the units asked about already put
 * into words, or `null` while the visitor does not know.
 */
export type BuildInquiryMessageInput = {
    readonly locale: SupportedLocale;
    readonly checkIn?: string;
    readonly checkOut?: string;
} & (
    | { readonly guests?: undefined; readonly capacity?: number; readonly units?: undefined }
    | { readonly guests: number; readonly capacity: number; readonly units?: undefined }
    | {
          readonly guests?: number;
          readonly capacity?: undefined;
          readonly units: string | null;
      }
);

/** Either a new draft or localized field errors; errors never replace the current draft. */
export type BuildInquiryMessageResult =
    | { readonly message: string; readonly errors?: never }
    | {
          readonly message?: never;
          readonly errors: Readonly<Partial<Record<'checkIn' | 'checkOut' | 'guests', string>>>;
      };

const dateSchema = z.string().date();
const capacitySchema = z.number().int().positive();

/** Validates optional booking fields without generating a draft. */
export function validateInquiryFields({
    locale,
    checkIn,
    checkOut,
    guests,
    capacity,
    units
}: BuildInquiryMessageInput): BuildInquiryMessageResult['errors'] {
    const { t } = createTranslations(locale);
    const errors: Partial<Record<'checkIn' | 'checkOut' | 'guests', string>> = {};
    if (checkIn && !dateSchema.safeParse(checkIn).success) {
        errors.checkIn = t('accommodations.detail.listingContact.errors.invalidDate');
    }
    if (checkOut && !dateSchema.safeParse(checkOut).success) {
        errors.checkOut = t('accommodations.detail.listingContact.errors.invalidDate');
    } else if (checkIn && checkOut && !errors.checkIn && checkOut <= checkIn) {
        errors.checkOut = t('accommodations.detail.listingContact.errors.checkOutAfterCheckIn');
    }
    if (guests !== undefined && units !== undefined) {
        if (!Number.isInteger(guests) || guests < 1) {
            errors.guests = t('accommodations.units.consult.guestsWhole');
        }
    } else if (guests !== undefined) {
        const limit = capacitySchema.safeParse(capacity);
        if (!limit.success) {
            errors.guests = t(
                'accommodations.detail.listingContact.errors.guestsCapacityUnavailable'
            );
        } else if (!Number.isInteger(guests) || guests < 1 || guests > limit.data) {
            errors.guests = t(
                'accommodations.detail.listingContact.errors.guestsRange',
                undefined,
                { capacity: limit.data }
            );
        }
    }
    return Object.keys(errors).length > 0 ? errors : undefined;
}

/** Words valid dates, `del 9/1 al 11/1`, or returns `undefined` when there are none. */
export function describeInquiryDates({
    locale,
    checkIn,
    checkOut
}: {
    readonly locale: SupportedLocale;
    readonly checkIn?: string;
    readonly checkOut?: string;
}): string | undefined {
    const { t } = createTranslations(locale);
    const formatter = new Intl.DateTimeFormat(toRegionalLocaleTag({ locale }), {
        day: 'numeric',
        month: 'numeric',
        timeZone: 'UTC'
    });
    const from = checkIn ? formatter.format(new Date(checkIn)) : undefined;
    const until = checkOut ? formatter.format(new Date(checkOut)) : undefined;
    const root = 'accommodations.detail.listingContact.inquiry';
    if (from && until) {
        return t(`${root}.dates`, undefined, { checkIn: from, checkOut: until });
    }
    if (from) return t(`${root}.from`, undefined, { checkIn: from });
    return until ? t(`${root}.until`, undefined, { checkOut: until }) : undefined;
}

/** Builds a localized inquiry from valid booking fields without changing visitor input. */
export function buildInquiryMessage(input: BuildInquiryMessageInput): BuildInquiryMessageResult {
    const errors = validateInquiryFields(input);
    if (errors) return { errors };
    const { locale, checkIn, checkOut, guests, units } = input;
    const { t, tPlural } = createTranslations(locale);
    if (!checkIn && !checkOut && guests === undefined && !units) {
        return { message: t('conversations.form.prefill.intro') };
    }

    const dates = describeInquiryDates({ locale, checkIn, checkOut });
    if (units !== undefined) {
        const root = 'accommodations.units.consult';
        return {
            message: [
                guests === undefined ? t(`${root}.hello`) : tPlural(`${root}.helloGuests`, guests),
                ...(units ? [t(`${root}.ask`, undefined, { units })] : []),
                dates ? t(`${root}.roomDates`, undefined, { dates }) : t(`${root}.room`)
            ].join(' ')
        };
    }
    if (guests === undefined) {
        return {
            message: t('accommodations.detail.listingContact.inquiry.withDates', undefined, {
                dates
            })
        };
    }
    const guestPhrase = tPlural('accommodations.detail.listingContact.inquiry.guests', guests);
    return {
        message: dates
            ? t('accommodations.detail.listingContact.inquiry.withDatesAndGuests', undefined, {
                  dates,
                  guests: guestPhrase
              })
            : t('accommodations.detail.listingContact.inquiry.withGuests', undefined, {
                  guests: guestPhrase
              })
    };
}

/**
 * Converts the raw booking inputs into the optional structured fields sent to the API
 * (HOS-2534). Empty or non-integer values are omitted. Callers pass the result only while
 * the fields validate.
 *
 * @param values - Raw string values of the arrival, departure and guests inputs.
 * @returns The subset of `checkIn`, `checkOut` and `guests` the visitor actually filled.
 */
export function toInquiryFields(values: {
    readonly checkIn: string;
    readonly checkOut: string;
    readonly guests: string;
}): { checkIn?: string; checkOut?: string; guests?: number } {
    const guests = values.guests === '' ? undefined : Number(values.guests);
    return {
        ...(values.checkIn ? { checkIn: values.checkIn } : {}),
        ...(values.checkOut ? { checkOut: values.checkOut } : {}),
        ...(guests !== undefined && Number.isInteger(guests) ? { guests } : {})
    };
}
