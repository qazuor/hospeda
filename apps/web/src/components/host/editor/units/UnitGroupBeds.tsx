/**
 * @file UnitGroupBeds.tsx
 * @description The beds of a unit group: a row for each kind, with how many of it (HOS-55).
 */

import { BED_KINDS } from '@repo/schemas';
import { useRef } from 'react';
import { Field } from '@/components/account/ui/Field';
import { Repeater } from '@/components/account/ui/Repeater';
import { Select } from '@/components/account/ui/Select';
import { TextInput } from '@/components/account/ui/TextInput';
import type { FieldErrors } from '@/lib/forms/field-errors';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './UnitGroupForm.module.css';
import type { UnitGroupBedValues } from './unit-group-form.schema';

const ROOT = 'accommodation-units.editor.form.beds';

/** Props of {@link UnitGroupBeds}. */
export interface UnitGroupBedsProps {
    readonly locale: SupportedLocale;
    /** Namespace of the ids of the form. */
    readonly prefix: string;
    /** The title already counts beds when they are sold one by one: this one says it is the kind. */
    readonly isByBed: boolean;
    readonly beds: readonly UnitGroupBedValues[];
    readonly fieldErrors: FieldErrors;
    readonly onChange: (beds: readonly UnitGroupBedValues[]) => void;
}

/**
 * The beds of the form.
 *
 * @param props - See {@link UnitGroupBedsProps}.
 */
export function UnitGroupBeds({
    locale,
    prefix,
    isByBed,
    beds,
    fieldErrors,
    onChange
}: UnitGroupBedsProps) {
    const { t } = createTranslations(locale);
    const added = useRef(0);
    const title = t(`${ROOT}.${isByBed ? 'titlePerBed' : 'title'}`);

    const replace = (index: number, changes: Partial<UnitGroupBedValues>): void =>
        onChange(beds.map((bed, at) => (at === index ? { ...bed, ...changes } : bed)));

    return (
        <div className={styles.beds}>
            <h3 className={styles.bedsTitle}>{title}</h3>
            <Repeater
                locale={locale}
                label={title}
                items={beds}
                getKey={({ key }) => key}
                getItemLabel={(_bed, index) =>
                    t(`${ROOT}.row`, undefined, { number: String(index + 1) })
                }
                renderItem={(bed, index) => (
                    <div className={styles.grid}>
                        <Field
                            locale={locale}
                            idParts={{ prefix, name: `beds.${index}.kind` }}
                            label={t(`${ROOT}.kind`)}
                            error={fieldErrors[`beds.${index}.kind`]}
                        >
                            <Select
                                value={bed.kind}
                                onChange={({ target }) => {
                                    const kind = BED_KINDS.find((one) => one === target.value);
                                    if (kind) replace(index, { kind });
                                }}
                            >
                                {BED_KINDS.map((kind) => (
                                    <option
                                        key={kind}
                                        value={kind}
                                    >
                                        {t(`${ROOT}.kinds.${kind}`)}
                                    </option>
                                ))}
                            </Select>
                        </Field>
                        <Field
                            locale={locale}
                            idParts={{ prefix, name: `beds.${index}.count` }}
                            label={t(`${ROOT}.count`)}
                            error={fieldErrors[`beds.${index}.count`]}
                        >
                            <TextInput
                                inputMode="numeric"
                                autoComplete="off"
                                value={bed.count}
                                onChange={({ target }) => replace(index, { count: target.value })}
                            />
                        </Field>
                    </div>
                )}
                onRemove={(index) => onChange(beds.filter((_bed, at) => at !== index))}
                onAdd={() => {
                    added.current += 1;
                    onChange([
                        ...beds,
                        { key: `added-${added.current}`, kind: BED_KINDS[0], count: '1' }
                    ]);
                }}
                addLabel={t(`${ROOT}.add`)}
                empty={{ title: t(`${ROOT}.empty`) }}
            />
        </div>
    );
}
