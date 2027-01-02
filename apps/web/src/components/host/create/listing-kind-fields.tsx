/**
 * @file listing-kind-fields.tsx
 * @description The choice of what a listing is (HOS-55): the three cards and the
 * short answers of a complex or hotel. Shared by the creation of a listing and by
 * the change of a draft, so both ask the same.
 */

import { BuildingsIcon, HomeIcon, TreeIcon } from '@repo/icons';
import { type AccommodationFamily, PLANNED_UNIT_COUNT_MAX } from '@repo/schemas';
import type { ReactNode, Ref } from 'react';
import { Field } from '@/components/account/ui/Field';
import { IconTile } from '@/components/account/ui/IconTile';
import { Radio, RadioGroup } from '@/components/account/ui/Radio';
import { TextInput } from '@/components/account/ui/TextInput';
import { buildFieldId } from '@/lib/forms/build-field-id';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './PublishKindChooser.module.css';
import {
    COMPLEX_UNIT_NOUNS,
    type ComplexUnitNoun,
    HOTEL_TYPES,
    type UnitFamily
} from './publish-kind';

const KINDS = [
    { value: 'SINGLE', Icon: HomeIcon },
    { value: 'COMPLEX', Icon: TreeIcon },
    { value: 'HOTEL', Icon: BuildingsIcon }
] as const satisfies ReadonlyArray<{ value: AccommodationFamily; Icon: typeof HomeIcon }>;

/** Props of {@link ListingKindCards}. */
export interface ListingKindCardsProps {
    /** Active UI locale. */
    readonly locale: SupportedLocale;
    /** The question. */
    readonly legend: ReactNode;
    /** Supporting text under the question. */
    readonly hint?: string;
    /** Error of the group. */
    readonly error?: string;
    /** The chosen card. */
    readonly value: AccommodationFamily | undefined;
    /** Called with the card the owner picks. */
    readonly onChange: (value: AccommodationFamily) => void;
    /** Which cards are offered, all three by default. */
    readonly offered?: readonly AccommodationFamily[];
    /** Ref of the first radio, the focus target of a missing answer. */
    readonly firstRef?: Ref<HTMLInputElement>;
}

/**
 * The cards "one accommodation", "a complex" and "a hotel or hostel".
 *
 * @param props - See {@link ListingKindCardsProps}
 * @returns A radio group
 */
export function ListingKindCards({
    locale,
    legend,
    hint,
    error,
    value,
    onChange,
    offered,
    firstRef
}: ListingKindCardsProps) {
    const { t } = createTranslations(locale);
    const kinds = offered ? KINDS.filter((kind) => offered.includes(kind.value)) : KINDS;

    return (
        <RadioGroup
            locale={locale}
            legend={legend}
            hint={hint}
            error={error}
            value={value ?? ''}
            onValueChange={(next) => {
                const chosen = kinds.find((kind) => kind.value === next)?.value;
                if (chosen !== undefined) onChange(chosen);
            }}
        >
            <div className={styles.kinds}>
                {kinds.map(({ value: kind, Icon }, index) => (
                    <Radio
                        key={kind}
                        ref={index === 0 ? firstRef : undefined}
                        variant="card"
                        value={kind}
                        label={
                            <span className={styles.kindLabel}>
                                <IconTile size="md">
                                    <Icon
                                        size="md"
                                        aria-hidden="true"
                                    />
                                </IconTile>
                                <strong>
                                    {t(`accommodation-units.create.kinds.${kind}.title`)}
                                </strong>
                            </span>
                        }
                        description={t(`accommodation-units.create.kinds.${kind}.description`)}
                    />
                ))}
            </div>
        </RadioGroup>
    );
}

/** Props of {@link UnitWhatField}. */
export interface UnitWhatFieldProps {
    /** Active UI locale. */
    readonly locale: SupportedLocale;
    /** Namespace of the field ids. */
    readonly idPrefix: string;
    /** A complex asks what it rents out, a hotel what it is. */
    readonly family: UnitFamily;
    readonly complexNoun: ComplexUnitNoun | undefined;
    readonly hotelType: string | undefined;
    /** Whether the answer of this family is missing. */
    readonly hasError: boolean;
    readonly onComplexNoun: (noun: ComplexUnitNoun | undefined) => void;
    readonly onHotelType: (type: (typeof HOTEL_TYPES)[number] | undefined) => void;
}

/**
 * "What do you rent out?" of a complex, or "What is it?" of a hotel.
 *
 * @param props - See {@link UnitWhatFieldProps}
 * @returns A radio group
 */
export function UnitWhatField({
    locale,
    idPrefix,
    family,
    complexNoun,
    hotelType,
    hasError,
    onComplexNoun,
    onHotelType
}: UnitWhatFieldProps) {
    const { t } = createTranslations(locale);
    const error = hasError ? t('accommodation-units.create.chooseToContinue') : undefined;

    if (family === 'HOTEL') {
        return (
            <RadioGroup
                key="hotel"
                locale={locale}
                legend={t('accommodation-units.create.form.whatIsIt')}
                error={error}
                value={hotelType ?? ''}
                onValueChange={(value) => {
                    onHotelType(HOTEL_TYPES.find((type) => type === value));
                }}
            >
                <div className={styles.options}>
                    {HOTEL_TYPES.map((type, index) => (
                        <Radio
                            key={type}
                            id={
                                index === 0
                                    ? buildFieldId({ prefix: idPrefix, name: 'type' })
                                    : undefined
                            }
                            value={type}
                            label={t(`host.miniForm.types.${type}`)}
                        />
                    ))}
                </div>
            </RadioGroup>
        );
    }

    return (
        <RadioGroup
            key="complex"
            locale={locale}
            legend={t('accommodation-units.create.form.whatDoYouRent')}
            error={error}
            value={complexNoun ?? ''}
            onValueChange={(value) => {
                onComplexNoun(COMPLEX_UNIT_NOUNS.find((noun) => noun === value));
            }}
        >
            <div className={styles.options}>
                {COMPLEX_UNIT_NOUNS.map((noun, index) => (
                    <Radio
                        key={noun}
                        id={
                            index === 0
                                ? buildFieldId({ prefix: idPrefix, name: 'unitNoun' })
                                : undefined
                        }
                        value={noun}
                        label={t(`accommodation-units.create.form.nouns.${noun}`)}
                    />
                ))}
            </div>
        </RadioGroup>
    );
}

/** Props of {@link UnitCountField}. */
export interface UnitCountFieldProps {
    /** Active UI locale. */
    readonly locale: SupportedLocale;
    /** Namespace of the field ids. */
    readonly idPrefix: string;
    /** A hotel counts rooms. */
    readonly family: UnitFamily;
    /** The count as typed. */
    readonly value: string;
    readonly error: string | undefined;
    readonly onChange: (value: string) => void;
    /** Supporting text, instead of the one of a new listing. */
    readonly hint?: string;
    /** @default true */
    readonly required?: boolean;
}

/**
 * "How many units / rooms do you have?".
 *
 * @param props - See {@link UnitCountFieldProps}
 * @returns A number field
 */
export function UnitCountField({
    locale,
    idPrefix,
    family,
    value,
    error,
    onChange,
    hint,
    required = true
}: UnitCountFieldProps) {
    const { t } = createTranslations(locale);
    const isHotel = family === 'HOTEL';

    return (
        <Field
            label={t(
                isHotel
                    ? 'accommodation-units.create.form.roomCount'
                    : 'accommodation-units.create.form.unitCount'
            )}
            hint={
                hint ??
                t(
                    isHotel
                        ? 'accommodation-units.create.form.roomCountHint'
                        : 'accommodation-units.create.form.unitCountHint'
                )
            }
            locale={locale}
            idParts={{ prefix: idPrefix, name: 'plannedUnitCount' }}
            error={error}
            required={required}
        >
            <TextInput
                type="number"
                inputMode="numeric"
                min={1}
                max={PLANNED_UNIT_COUNT_MAX}
                step={1}
                className={styles.count}
                value={value}
                onChange={(event) => {
                    onChange(event.target.value);
                }}
            />
        </Field>
    );
}
