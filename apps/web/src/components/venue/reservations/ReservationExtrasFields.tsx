/**
 * @file ReservationExtrasFields.tsx
 * @description The optional fields of the booking form that the venue's plan unlocks:
 * "Es un grupo" with its name (HOS-2277) and "Es mi cumpleaños" with the benefit's
 * conditions (HOS-2278). Extracted from the booking island so it stays small.
 *
 * Everything the owner or the guest typed (the benefit text, the group name) is
 * rendered as text by React, never as HTML. The birthday warnings are local and
 * advisory: the API validates the conditions again and may still refuse.
 *
 * @module components/venue/reservations/ReservationExtrasFields
 */

import { FieldError, fieldErrorId } from '@/components/ui/FieldError';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    type BirthdayConditionIssue,
    birthdayConditionIssues,
    type VenueBirthdayBenefitView
} from '@/lib/venue-reservations/birthday-benefit';
import { reservationFieldId } from '@/lib/venue-reservations/reservation-form-errors';
import styles from './VenueReservationButton.module.css';

/** Longest group name the API accepts. */
export const GROUP_NAME_MAX = 80;

/** Props of {@link ReservationExtrasFields}. */
export interface ReservationExtrasFieldsProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** The venue accepts named groups (public payload `groupReservationsEnabled`). */
    readonly groupEnabled: boolean;
    /** The venue's birthday benefit, or `null` when it has none. */
    readonly benefit: VenueBirthdayBenefitView | null;
    readonly isGroup: boolean;
    readonly groupName: string;
    readonly isBirthday: boolean;
    /** People typed so far (`0` while invalid) and the chosen service date, for the warnings. */
    readonly partySize: number;
    readonly date: string;
    /** Validation message of the group name, when it failed on send. */
    readonly groupNameError?: string | null;
    readonly onGroupChange: (checked: boolean) => void;
    readonly onGroupNameChange: (value: string) => void;
    readonly onBirthdayChange: (checked: boolean) => void;
}

/**
 * Renders the group and birthday controls. Renders nothing when the venue offers neither.
 *
 * @param props - See {@link ReservationExtrasFieldsProps}.
 */
export function ReservationExtrasFields({
    locale,
    groupEnabled,
    benefit,
    isGroup,
    groupName,
    isBirthday,
    partySize,
    date,
    groupNameError,
    onGroupChange,
    onGroupNameChange,
    onBirthdayChange
}: ReservationExtrasFieldsProps) {
    const { t } = createTranslations(locale);
    if (!groupEnabled && !benefit) return null;

    const issues: readonly BirthdayConditionIssue[] =
        isBirthday && benefit ? birthdayConditionIssues({ benefit, partySize, date }) : [];

    return (
        <fieldset
            className={styles.extras}
            data-testid="reservation-extras"
        >
            {groupEnabled && (
                <>
                    <label className={styles.kindOption}>
                        <input
                            type="checkbox"
                            checked={isGroup}
                            onChange={(event) => onGroupChange(event.target.checked)}
                        />
                        {t('venue.group.booking.isGroup')}
                    </label>
                    {isGroup && (
                        <div className={styles.field}>
                            <label className={styles.field}>
                                <span className={styles.label}>
                                    {t('venue.group.booking.name')}
                                </span>
                                <input
                                    id={reservationFieldId('groupName')}
                                    type="text"
                                    className={styles.input}
                                    value={groupName}
                                    maxLength={GROUP_NAME_MAX}
                                    placeholder={t('venue.group.booking.namePlaceholder')}
                                    aria-invalid={!!groupNameError}
                                    aria-describedby={
                                        groupNameError
                                            ? `venue-reservation-group-hint ${fieldErrorId(reservationFieldId('groupName'))}`
                                            : 'venue-reservation-group-hint'
                                    }
                                    onChange={(event) => onGroupNameChange(event.target.value)}
                                    required
                                />
                                <span
                                    id="venue-reservation-group-hint"
                                    className={styles.hint}
                                >
                                    {t('venue.group.booking.nameHint')}
                                </span>
                            </label>
                            <FieldError
                                id={fieldErrorId(reservationFieldId('groupName'))}
                                message={groupNameError}
                            />
                        </div>
                    )}
                </>
            )}
            {benefit && (
                <>
                    <label className={styles.kindOption}>
                        <input
                            type="checkbox"
                            checked={isBirthday}
                            onChange={(event) => onBirthdayChange(event.target.checked)}
                        />
                        {t('venue.birthday.booking.isBirthday')}
                    </label>
                    {isBirthday && (
                        <div
                            className={styles.birthdayInfo}
                            role="status"
                            aria-live="polite"
                        >
                            <p className={styles.hint}>
                                <strong>{benefit.title}</strong>
                            </p>
                            {benefit.minPartySize !== null && (
                                <p className={styles.hint}>
                                    {t('venue.birthday.block.minParty', undefined, {
                                        count: benefit.minPartySize
                                    })}
                                </p>
                            )}
                            {benefit.requiresId && (
                                <p className={styles.hint}>
                                    {t('venue.birthday.block.requiresId')}
                                </p>
                            )}
                            {issues.includes('min_party') && benefit.minPartySize !== null && (
                                <p className={styles.warning}>
                                    {t('venue.birthday.booking.warnMinParty', undefined, {
                                        count: benefit.minPartySize
                                    })}
                                </p>
                            )}
                            {issues.includes('day_not_valid') && benefit.validWeekdays && (
                                <p className={styles.warning}>
                                    {t('venue.birthday.booking.warnDay', undefined, {
                                        days: benefit.validWeekdays
                                            .map((day) => t(`venue.birthday.weekdays.${day}`))
                                            .join(', ')
                                    })}
                                </p>
                            )}
                        </div>
                    )}
                </>
            )}
        </fieldset>
    );
}
