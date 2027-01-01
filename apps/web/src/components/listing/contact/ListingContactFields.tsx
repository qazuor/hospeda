/**
 * @file ListingContactFields.tsx
 * @description Arrival, departure and guests of the contact panel. The inputs are uncontrolled:
 * the panel reads them through `controls`, partial native entries included.
 */

import type { RefObject } from 'react';
import { FieldError } from '@/components/ui/FieldError';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { validateInquiryFields } from '@/lib/listing-contact/build-inquiry-message';
import styles from './ListingContactPanel.module.css';

/** The booking fields, in order. */
export const fields = ['checkIn', 'checkOut', 'guests'] as const;

/** Raw value of each booking field. */
export type FieldValues = Readonly<Record<(typeof fields)[number], string>>;

/** The mounted input of each booking field. */
export type FieldControls = Partial<Record<(typeof fields)[number], HTMLInputElement | null>>;

/** The fields of an untouched form. */
export const emptyFields: FieldValues = { checkIn: '', checkOut: '', guests: '' };

/** The party size of the form, when it is a whole number of people. */
export function readGuests({ guests }: FieldValues): number | undefined {
    const count = Number(guests);
    return Number.isInteger(count) && count > 0 ? count : undefined;
}

/** Props of {@link ListingContactFields}. */
export interface ListingContactFieldsProps {
    readonly fieldId: string;
    readonly values: FieldValues;
    readonly errors: ReturnType<typeof validateInquiryFields>;
    readonly guestLimit: number | undefined;
    /** Say in each label that the field is optional. */
    readonly isOptionalShown: boolean;
    /** The panel shows a notice with id `<fieldId>-guests-max`. */
    readonly isOverMaxGuests: boolean;
    readonly controls: RefObject<FieldControls>;
    readonly onSync: () => void;
    readonly locale: SupportedLocale;
}

/**
 * The booking fields.
 *
 * @param props - See {@link ListingContactFieldsProps}.
 */
export function ListingContactFields({
    fieldId,
    values,
    errors,
    guestLimit,
    isOptionalShown,
    isOverMaxGuests,
    controls,
    onSync,
    locale
}: ListingContactFieldsProps) {
    const { t } = createTranslations(locale);
    return (
        <div className={styles.fields}>
            {fields.map((field) => {
                const id = `${fieldId}-${field}`;
                const guests = field === 'guests';
                const error = errors?.[field];
                const label = t(`accommodations.detail.listingContact.fields.${field}`);
                return (
                    <div
                        className={styles.field}
                        key={field}
                    >
                        <label htmlFor={id}>
                            {isOptionalShown
                                ? t('accommodations.units.consult.optional', undefined, {
                                      field: label
                                  })
                                : label}
                        </label>
                        <input
                            id={id}
                            ref={(control) => {
                                controls.current[field] = control;
                            }}
                            type={guests ? 'number' : 'date'}
                            min={guests ? 1 : undefined}
                            max={guests ? guestLimit : undefined}
                            step={guests ? 1 : undefined}
                            placeholder={t(
                                `accommodations.detail.listingContact.placeholders.${field}`
                            )}
                            defaultValue={values[field]}
                            onInput={onSync}
                            onChange={guests ? undefined : onSync}
                            aria-invalid={Boolean(error)}
                            aria-describedby={
                                error
                                    ? `${id}-error`
                                    : !guests && !values[field]
                                      ? `${id}-hint`
                                      : guests && isOverMaxGuests
                                        ? `${id}-max`
                                        : undefined
                            }
                        />
                        {!guests && !values[field] && (
                            <small id={`${id}-hint`}>
                                {t(`accommodations.detail.listingContact.placeholders.${field}`)}
                            </small>
                        )}
                        <FieldError
                            id={`${id}-error`}
                            message={error}
                        />
                    </div>
                );
            })}
        </div>
    );
}
