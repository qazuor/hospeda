/**
 * @file ReservationFormFields.tsx
 * @description The fields of the venue booking form, with their per-field
 * validation messages. State and submission stay in the booking island.
 *
 * @module components/venue/reservations/ReservationFormFields
 */

import { FieldError, fieldErrorId } from '@/components/ui/FieldError';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { VenueBirthdayBenefitView } from '@/lib/venue-reservations/birthday-benefit';
import {
    type ReservationField,
    type ReservationFieldErrors,
    reservationFieldId
} from '@/lib/venue-reservations/reservation-form-errors';
import type { ReservationKind } from '@/lib/venue-reservations/reservation-view';
import { ReservationExtrasFields } from './ReservationExtrasFields';
import styles from './VenueReservationButton.module.css';

const PARTY_MIN = 1;
const PARTY_MAX = 50;
const NOTE_MAX = 300;

/** Answer of the "is there room?" lookup. */
export type AvailabilityState = 'idle' | 'checking' | 'available' | 'unavailable' | 'failed';

/** Props of {@link ReservationFormFields}. */
export interface ReservationFormFieldsProps {
    readonly locale: SupportedLocale;
    readonly kinds: readonly ReservationKind[];
    readonly kind: ReservationKind;
    readonly date: string;
    /** Bookable date window. */
    readonly range: { readonly min: string; readonly max: string };
    readonly time: string;
    readonly partySize: string;
    /** People typed so far, `0` while invalid. */
    readonly validPartySize: number;
    readonly phone: string;
    readonly note: string;
    readonly availability: AvailabilityState;
    /** Fields that failed on send. */
    readonly errors: ReservationFieldErrors;
    readonly groupEnabled: boolean;
    readonly birthdayBenefit: VenueBirthdayBenefitView | null;
    readonly isGroup: boolean;
    readonly groupName: string;
    readonly isBirthday: boolean;
    readonly onKindChange: (kind: ReservationKind) => void;
    readonly onDateChange: (value: string) => void;
    readonly onTimeChange: (value: string) => void;
    readonly onPartySizeChange: (value: string) => void;
    readonly onPhoneChange: (value: string) => void;
    readonly onNoteChange: (value: string) => void;
    readonly onGroupChange: (checked: boolean) => void;
    readonly onGroupNameChange: (value: string) => void;
    readonly onBirthdayChange: (checked: boolean) => void;
}

/**
 * Renders the booking form fields.
 *
 * @param props - See {@link ReservationFormFieldsProps}.
 */
export function ReservationFormFields({
    locale,
    kinds,
    kind,
    date,
    range,
    time,
    partySize,
    validPartySize,
    phone,
    note,
    availability,
    errors,
    groupEnabled,
    birthdayBenefit,
    isGroup,
    groupName,
    isBirthday,
    onKindChange,
    onDateChange,
    onTimeChange,
    onPartySizeChange,
    onPhoneChange,
    onNoteChange,
    onGroupChange,
    onGroupNameChange,
    onBirthdayChange
}: ReservationFormFieldsProps) {
    const { t } = createTranslations(locale);
    const errorText = (field: ReservationField) => {
        const key = errors[field];
        return key ? t(key) : null;
    };
    const errorProps = (field: ReservationField, hintId?: string) => ({
        id: reservationFieldId(field),
        'aria-invalid': !!errors[field],
        'aria-describedby':
            [hintId, errors[field] ? fieldErrorId(reservationFieldId(field)) : null]
                .filter(Boolean)
                .join(' ') || undefined
    });
    const fieldError = (field: ReservationField) => (
        <FieldError
            id={fieldErrorId(reservationFieldId(field))}
            message={errorText(field)}
        />
    );
    const availabilityText: Record<AvailabilityState, string> = {
        idle: t('venue.reservations.availability.idle'),
        checking: t('venue.reservations.availability.checking'),
        available: t('venue.reservations.availability.available'),
        unavailable: t('venue.reservations.availability.unavailable'),
        failed: t('venue.reservations.availability.failed')
    };

    return (
        <>
            {kinds.length === 1 && (
                <p className={styles.kindOption}>
                    <span className={styles.label}>{t('venue.reservations.fields.kind')}:</span>
                    {t(`venue.reservations.kinds.${kind}`)}
                </p>
            )}
            {kinds.length > 1 && (
                <fieldset className={styles.kinds}>
                    <legend className={styles.label}>{t('venue.reservations.fields.kind')}</legend>
                    {kinds.map((option) => (
                        <label
                            key={option}
                            className={styles.kindOption}
                        >
                            <input
                                type="radio"
                                name="reservation-kind"
                                value={option}
                                checked={kind === option}
                                onChange={() => onKindChange(option)}
                            />
                            {t(`venue.reservations.kinds.${option}`)}
                        </label>
                    ))}
                </fieldset>
            )}

            <div className={styles.field}>
                <label className={styles.field}>
                    <span className={styles.label}>{t('venue.reservations.fields.date')}</span>
                    <input
                        type="date"
                        className={styles.input}
                        value={date}
                        min={range.min}
                        max={range.max}
                        onChange={(event) => onDateChange(event.target.value)}
                        {...errorProps('date', 'venue-reservation-date-hint')}
                        required
                    />
                    <span
                        id="venue-reservation-date-hint"
                        className={styles.hint}
                    >
                        {t('venue.reservations.fields.dateHint')}
                    </span>
                </label>
                {fieldError('date')}
            </div>

            <div className={styles.row}>
                <div className={styles.field}>
                    <label className={styles.field}>
                        <span className={styles.label}>{t('venue.reservations.fields.time')}</span>
                        <input
                            type="time"
                            className={styles.input}
                            value={time}
                            onChange={(event) => onTimeChange(event.target.value)}
                            {...errorProps('time')}
                            required
                        />
                    </label>
                    {fieldError('time')}
                </div>
                <div className={styles.field}>
                    <label className={styles.field}>
                        <span className={styles.label}>
                            {t('venue.reservations.fields.partySize')}
                        </span>
                        <input
                            type="number"
                            className={styles.input}
                            value={partySize}
                            min={PARTY_MIN}
                            max={PARTY_MAX}
                            inputMode="numeric"
                            onChange={(event) => onPartySizeChange(event.target.value)}
                            {...errorProps('partySize')}
                            required
                        />
                    </label>
                    {fieldError('partySize')}
                </div>
            </div>

            <p
                className={styles.availability}
                data-state={availability}
                role="status"
                aria-live="polite"
            >
                {availabilityText[availability]}
            </p>

            <ReservationExtrasFields
                locale={locale}
                groupEnabled={groupEnabled}
                benefit={birthdayBenefit}
                isGroup={isGroup}
                groupName={groupName}
                isBirthday={isBirthday}
                partySize={validPartySize}
                date={date}
                groupNameError={errorText('groupName')}
                onGroupChange={onGroupChange}
                onGroupNameChange={onGroupNameChange}
                onBirthdayChange={onBirthdayChange}
            />

            <div className={styles.field}>
                <label className={styles.field}>
                    <span className={styles.label}>{t('venue.reservations.fields.phone')}</span>
                    <input
                        type="tel"
                        className={styles.input}
                        value={phone}
                        onChange={(event) => onPhoneChange(event.target.value)}
                        autoComplete="tel"
                        {...errorProps('phone', 'venue-reservation-phone-hint')}
                        required
                    />
                    <span
                        id="venue-reservation-phone-hint"
                        className={styles.hint}
                    >
                        {t('venue.reservations.fields.phoneHint')}
                    </span>
                </label>
                {fieldError('phone')}
            </div>

            <label className={styles.field}>
                <span className={styles.label}>{t('venue.reservations.fields.note')}</span>
                <textarea
                    className={styles.input}
                    value={note}
                    maxLength={NOTE_MAX}
                    rows={3}
                    placeholder={t('venue.reservations.fields.notePlaceholder')}
                    onChange={(event) => onNoteChange(event.target.value)}
                />
            </label>
        </>
    );
}
