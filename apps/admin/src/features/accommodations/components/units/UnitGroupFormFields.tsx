import {
    BED_KINDS,
    type BedKind,
    findFieldsToReview,
    type OwnerUnitGroup,
    type ResoldFieldModes,
    UNIT_GROUP_TEXT_LIMITS,
    type UnitGroupBedValues,
    type UnitGroupFormValues,
    type UnitNoun
} from '@repo/schemas';
import type { ComponentProps, ReactNode } from 'react';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useTranslations } from '@/hooks/use-translations';
import { FieldRow } from './FieldRow';

const FORM = 'accommodation-units.editor.form';
const PANEL = 'admin-pages.accommodations.units.form';
const SELECT_CLASS = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/** Props of {@link UnitGroupFormFields}. */
export interface UnitGroupFormFieldsProps {
    readonly values: UnitGroupFormValues;
    readonly fieldErrors: Readonly<Record<string, string>>;
    readonly typedFor: ResoldFieldModes;
    readonly currency: OwnerUnitGroup['currency'];
    readonly isHotel: boolean;
    readonly unitNoun: UnitNoun;
    /** A new group also says how many units it has. */
    readonly isNew: boolean;
    /** The plan of a conversion has no description for a group. */
    readonly hasDescription?: boolean;
    readonly onChange: (changes: Partial<UnitGroupFormValues>) => void;
}

/** The fields of a unit group, as text: a number input would drop what it cannot read. */
export function UnitGroupFormFields({
    values,
    fieldErrors,
    typedFor,
    currency,
    isHotel,
    unitNoun,
    isNew,
    hasDescription = true,
    onChange
}: UnitGroupFormFieldsProps) {
    const { t } = useTranslations();
    const addedBeds = useRef(0);
    const isByBed = isHotel && values.saleMode === 'BED';
    const toReview = findFieldsToReview({ values, typedFor });

    const changeBed = (key: string, changes: Partial<UnitGroupBedValues>): void =>
        onChange({
            beds: values.beds.map((bed) => (bed.key === key ? { ...bed, ...changes } : bed))
        });

    const renderText = ({
        name,
        label,
        hint,
        ...input
    }: {
        readonly name: Exclude<
            keyof UnitGroupFormValues,
            'beds' | 'saleMode' | 'bathroomKind' | 'description'
        >;
        readonly label: string;
        readonly hint?: ReactNode;
    } & Pick<ComponentProps<'input'>, 'inputMode' | 'maxLength'>) => (
        <FieldRow
            id={`unit-group-${name}`}
            label={label}
            hint={hint}
            error={fieldErrors[name]}
        >
            {(control) => (
                <Input
                    {...control}
                    {...input}
                    autoComplete="off"
                    value={values[name]}
                    onChange={({ target }) => onChange({ [name]: target.value })}
                />
            )}
        </FieldRow>
    );

    return (
        <div className="grid gap-4 sm:grid-cols-2">
            {isHotel ? (
                <FieldRow
                    id="unit-group-saleMode"
                    label={t(`${PANEL}.saleMode`)}
                    error={fieldErrors.saleMode}
                    className="space-y-1 sm:col-span-2"
                >
                    {(control) => (
                        <select
                            {...control}
                            className={SELECT_CLASS}
                            value={values.saleMode}
                            onChange={({ target }) =>
                                onChange({ saleMode: target.value === 'BED' ? 'BED' : 'UNIT' })
                            }
                        >
                            <option value="UNIT">{t(`${FORM}.saleMode.UNIT`)}</option>
                            <option value="BED">{t(`${FORM}.saleMode.BED`)}</option>
                        </select>
                    )}
                </FieldRow>
            ) : null}
            {renderText({
                name: 'name',
                label: t(`${FORM}.name`),
                maxLength: UNIT_GROUP_TEXT_LIMITS.name
            })}
            {renderText({
                name: 'price',
                label: t(`${FORM}.${isByBed ? 'pricePerBed' : 'price'}`, { currency }),
                hint: toReview.includes('price')
                    ? t(`${FORM}.review.price.${values.saleMode}`)
                    : undefined,
                inputMode: 'decimal'
            })}
            {renderText({
                name: 'capacity',
                label: t(`${FORM}.${isByBed ? 'bedCapacity' : 'capacity'}`),
                hint: toReview.includes('capacity')
                    ? t(`${FORM}.review.capacity.${values.saleMode}`)
                    : undefined,
                inputMode: 'numeric'
            })}
            {renderText({
                name: 'bedrooms',
                label: t(`${FORM}.bedrooms`),
                hint: t(`${FORM}.${unitNoun === 'ROOM' ? 'roomBedroomsHint' : 'bedroomsHint'}`),
                inputMode: 'numeric'
            })}
            <FieldRow
                id="unit-group-bathroomKind"
                label={t(`${FORM}.bathroomKind.question`)}
                error={fieldErrors.bathroomKind}
            >
                {(control) => (
                    <select
                        {...control}
                        className={SELECT_CLASS}
                        value={values.bathroomKind}
                        onChange={({ target }) =>
                            onChange({
                                bathroomKind: target.value === 'SHARED' ? 'SHARED' : 'PRIVATE'
                            })
                        }
                    >
                        <option value="PRIVATE">{t(`${FORM}.bathroomKind.PRIVATE`)}</option>
                        <option value="SHARED">{t(`${FORM}.bathroomKind.SHARED`)}</option>
                    </select>
                )}
            </FieldRow>
            {values.bathroomKind === 'PRIVATE'
                ? renderText({
                      name: 'bathrooms',
                      label: t(`${FORM}.bathrooms`),
                      inputMode: 'numeric'
                  })
                : null}
            {renderText({ name: 'areaM2', label: t(`${FORM}.area`), inputMode: 'numeric' })}
            {isNew
                ? renderText({
                      name: 'unitCount',
                      label: t(`${PANEL}.unitCount`),
                      inputMode: 'numeric'
                  })
                : null}

            <fieldset className="space-y-2 sm:col-span-2">
                <legend className="font-medium text-sm">
                    {t(`${FORM}.beds.${isByBed ? 'titlePerBed' : 'title'}`)}
                </legend>
                {values.beds.length === 0 ? (
                    <p className="text-muted-foreground text-sm">{t(`${FORM}.beds.empty`)}</p>
                ) : null}
                {values.beds.map(({ key, kind, count }, index) => (
                    <div
                        key={key}
                        className="flex flex-wrap items-start gap-2"
                    >
                        <FieldRow
                            id={`unit-group-beds.${index}.kind`}
                            label={t(`${FORM}.beds.row`, { number: index + 1 })}
                            error={fieldErrors[`beds.${index}.kind`]}
                        >
                            {(control) => (
                                <select
                                    {...control}
                                    className={SELECT_CLASS}
                                    value={kind}
                                    onChange={({ target }) =>
                                        changeBed(key, { kind: target.value as BedKind })
                                    }
                                >
                                    {BED_KINDS.map((option) => (
                                        <option
                                            key={option}
                                            value={option}
                                        >
                                            {t(`${FORM}.beds.kinds.${option}`)}
                                        </option>
                                    ))}
                                </select>
                            )}
                        </FieldRow>
                        <FieldRow
                            id={`unit-group-beds.${index}.count`}
                            label={t(`${FORM}.beds.count`)}
                            error={fieldErrors[`beds.${index}.count`]}
                        >
                            {(control) => (
                                <Input
                                    {...control}
                                    autoComplete="off"
                                    inputMode="numeric"
                                    value={count}
                                    onChange={({ target }) =>
                                        changeBed(key, { count: target.value })
                                    }
                                />
                            )}
                        </FieldRow>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="self-end"
                            onClick={() =>
                                onChange({ beds: values.beds.filter((bed) => bed.key !== key) })
                            }
                        >
                            {t(`${PANEL}.removeBed`, { number: index + 1 })}
                        </Button>
                    </div>
                ))}
                {fieldErrors.beds ? (
                    <p className="text-destructive text-sm">{fieldErrors.beds}</p>
                ) : null}
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                        addedBeds.current += 1;
                        onChange({
                            beds: [
                                ...values.beds,
                                { key: `added-${addedBeds.current}`, kind: 'SINGLE', count: '1' }
                            ]
                        });
                    }}
                >
                    {t(`${FORM}.beds.add`)}
                </Button>
            </fieldset>

            {hasDescription ? (
                <FieldRow
                    id="unit-group-description"
                    label={t(`${FORM}.description`)}
                    error={fieldErrors.description}
                    className="space-y-1 sm:col-span-2"
                >
                    {(control) => (
                        <Textarea
                            {...control}
                            rows={4}
                            maxLength={UNIT_GROUP_TEXT_LIMITS.description}
                            value={values.description}
                            onChange={({ target }) => onChange({ description: target.value })}
                        />
                    )}
                </FieldRow>
            ) : null}
        </div>
    );
}
