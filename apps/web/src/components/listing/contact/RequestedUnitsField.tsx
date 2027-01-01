/**
 * @file RequestedUnitsField.tsx
 * @description "¿Por cuál consultás?" of the contact panel of a complex or hotel (HOS-55).
 */

import type { Ref } from 'react';
import { useId } from 'react';
import { FieldError } from '@/components/ui/FieldError';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { UnitOption } from '@/lib/units/requested-units-draft';
import styles from './RequestedUnitsField.module.css';

/** Props of {@link RequestedUnitsField}. */
export interface RequestedUnitsFieldProps {
    readonly options: readonly UnitOption[];
    /** Value of the chosen option. */
    readonly value: string;
    /** The server answered that a chosen unit is no longer part of the listing. */
    readonly isUnavailable: boolean;
    readonly onChange: (value: string) => void;
    readonly selectRef: Ref<HTMLSelectElement>;
    readonly locale: SupportedLocale;
}

/**
 * The choice of units, as a native select.
 *
 * @param props - See {@link RequestedUnitsFieldProps}.
 */
export function RequestedUnitsField({
    options,
    value,
    isUnavailable,
    onChange,
    selectRef,
    locale
}: RequestedUnitsFieldProps) {
    const { t } = createTranslations(locale);
    const id = useId();
    const noteId = `${id}-note`;
    const errorId = `${id}-error`;
    return (
        <div className={styles.field}>
            <label htmlFor={id}>{t('accommodations.units.consult.label')}</label>
            <select
                id={id}
                ref={selectRef}
                className={styles.select}
                value={value}
                onChange={(event) => onChange(event.currentTarget.value)}
                aria-invalid={isUnavailable}
                aria-describedby={isUnavailable ? `${errorId} ${noteId}` : noteId}
            >
                {options.map((option) => (
                    <option
                        key={option.value}
                        value={option.value}
                    >
                        {option.label}
                    </option>
                ))}
            </select>
            <small
                id={noteId}
                className={styles.note}
            >
                {t('accommodations.units.consult.note')}
            </small>
            <FieldError
                id={errorId}
                message={isUnavailable ? t('accommodations.units.consult.unavailable') : null}
            />
        </div>
    );
}
