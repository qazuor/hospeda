/**
 * @file UnitGroupForm.client.tsx
 * @description The page where the owner of a complex or hotel creates a group of identical units,
 * or edits its data (HOS-55).
 */

import {
    type AccommodationFamily,
    type OwnerUnitGroup,
    type OwnerUnitGroupWithUnits,
    type ResoldField,
    resolveUnitNoun,
    UNIT_GROUP_TEXT_LIMITS,
    type UnitGroupFormValues,
    type UnitNoun
} from '@repo/schemas';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { EditorSaveBar } from '@/components/account/editor-shell/EditorSaveBar';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import { Field } from '@/components/account/ui/Field';
import { Radio, RadioGroup } from '@/components/account/ui/Radio';
import { Textarea } from '@/components/account/ui/Textarea';
import { TextInput } from '@/components/account/ui/TextInput';
import { TextLink } from '@/components/account/ui/TextLink';
import type { AmenityData } from '@/lib/api/types';
import { focusFirstInvalidField } from '@/lib/forms/focus-first-invalid-field';
import { useUnsavedChangesGuard } from '@/lib/forms/use-unsaved-changes-guard';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { UnitGroupAmenities } from './UnitGroupAmenities.client';
import { UnitGroupBeds } from './UnitGroupBeds';
import styles from './UnitGroupForm.module.css';
import { UnitGroupPhotos } from './UnitGroupPhotos.client';
import { UnitRows } from './UnitRows.client';
import { readUnitWords } from './unit-words';
import { useUnitGroupForm } from './use-unit-group-form';

const ROOT = 'accommodation-units.editor.form';
const PREFIX = 'unit-group';

/** Props of {@link UnitGroupForm}. */
export interface UnitGroupFormProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly family: AccommodationFamily;
    readonly unitNoun: UnitNoun;
    /** The group to edit. `null` to create one. */
    readonly group: OwnerUnitGroupWithUnits | null;
    /** The status of the listing: its units are shown only while it is `PUBLISHED`. */
    readonly publicationStatus: string;
    /** The groups the listing already has. */
    readonly knownGroupIds: readonly string[];
    /** The currency of the prices of the listing: every group shares it. */
    readonly currency: OwnerUnitGroup['currency'];
    /** The catalog of amenities. */
    readonly amenities: readonly AmenityData[];
    /** The amenities of the whole listing, which a group cannot repeat. */
    readonly sharedAmenityIds: readonly string[];
}

/** A field of the form that is a line of text. */
interface TextFieldOptions {
    readonly name: Exclude<
        keyof UnitGroupFormValues,
        'beds' | 'amenityIds' | 'saleMode' | 'bathroomKind' | 'description'
    >;
    readonly label: string;
    readonly hint?: ReactNode;
    readonly inputMode?: 'numeric' | 'decimal';
    readonly maxLength?: number;
    readonly required?: boolean;
    readonly optional?: boolean;
}

/**
 * The form of a unit group.
 *
 * @param props - See {@link UnitGroupFormProps}.
 */
export function UnitGroupForm({
    locale,
    accommodationId,
    family,
    unitNoun: listingNoun,
    group,
    publicationStatus,
    knownGroupIds,
    currency,
    amenities,
    sharedAmenityIds
}: UnitGroupFormProps) {
    const { t } = createTranslations(locale);
    const unitNoun = resolveUnitNoun({ family, unitNoun: listingNoun });
    const words = readUnitWords({ unitNoun, t });
    const isPhotoBusy = useRef(false);
    const [isSavingPhotos, setIsSavingPhotos] = useState(false);
    const tellPhotoBusy = useCallback((isBusy: boolean) => {
        isPhotoBusy.current = isBusy;
        setIsSavingPhotos(isBusy);
    }, []);
    const hasUnitWork = useRef(false);
    const tellUnitWork = useCallback((hasWork: boolean) => {
        hasUnitWork.current = hasWork;
    }, []);
    const form = useUnitGroupForm({
        locale,
        accommodationId,
        family,
        initialGroup: group,
        knownGroupIds,
        currency,
        initialSharedAmenityIds: sharedAmenityIds,
        isPhotoBusy,
        hasUnitWork,
        words,
        t
    });
    const { values, fieldErrors, isByBed, toReview, change } = form;

    // Leaving now would cut the photos that are going up.
    useUnsavedChangesGuard({
        isDirty: isSavingPhotos,
        message: t('accommodation-units.editor.units.leaveUpload'),
        title: t('common.confirmations.unsavedChanges.title'),
        confirmLabel: t('common.confirmations.unsavedChanges.confirm'),
        cancelLabel: t('common.confirmations.unsavedChanges.cancel'),
        guardsSaves: false,
        locale
    });

    // The unit list links to the field that is missing.
    useEffect(() => {
        const field = window.location.hash.slice(1);
        if (field) focusFirstInvalidField({ fieldNames: [field], prefix: PREFIX });
    }, []);

    const renderText = ({ name, label, hint, required, optional, ...input }: TextFieldOptions) => (
        <Field
            locale={locale}
            idParts={{ prefix: PREFIX, name }}
            label={label}
            hint={hint}
            error={fieldErrors[name]}
            required={required}
            optional={optional}
        >
            <TextInput
                {...input}
                autoComplete="off"
                value={values[name]}
                onChange={({ target }) => change({ [name]: target.value })}
            />
        </Field>
    );
    /** Asks to look again at a number that was typed for the other way of selling. */
    const reviewHint = (name: ResoldField): ReactNode =>
        toReview.includes(name) ? (
            <span className={styles.review}>{t(`${ROOT}.review.${name}.${values.saleMode}`)}</span>
        ) : undefined;
    const full = (children: ReactNode) => <div className={styles.full}>{children}</div>;

    return (
        <div className={styles.root}>
            <TextLink
                className={styles.back}
                href={buildUrl({
                    locale,
                    path: `mi-cuenta/propiedades/${accommodationId}/editar/unidades`
                })}
            >
                <span aria-hidden="true">‹ </span>
                {t(`${ROOT}.back.${words.gender}`, undefined, { nouns: words.nouns })}
            </TextLink>

            <EditorSection
                locale={locale}
                title={t(`${ROOT}.data`)}
                helpId={sectionHelpId({ vertical: 'accommodation', slug: 'unidades' })}
                subject={{ family, unitNoun }}
            >
                <p className={styles.help}>{t(`${ROOT}.help`)}</p>
                <div className={styles.grid}>
                    {family === 'HOTEL'
                        ? full(
                              <RadioGroup
                                  locale={locale}
                                  legend={t(`${ROOT}.saleMode.question`)}
                                  value={values.saleMode}
                                  error={fieldErrors.saleMode}
                                  onValueChange={(value) =>
                                      change({ saleMode: value === 'BED' ? 'BED' : 'UNIT' })
                                  }
                              >
                                  <Radio
                                      value="UNIT"
                                      label={t(`${ROOT}.saleMode.UNIT`)}
                                  />
                                  <Radio
                                      value="BED"
                                      label={t(`${ROOT}.saleMode.BED`)}
                                  />
                              </RadioGroup>
                          )
                        : null}
                    {renderText({
                        name: 'name',
                        label: t(`${ROOT}.name`),
                        hint: t(`${ROOT}.nameHint`),
                        maxLength: UNIT_GROUP_TEXT_LIMITS.name,
                        required: true
                    })}
                    {renderText({
                        name: 'price',
                        label: t(`${ROOT}.${isByBed ? 'pricePerBed' : 'price'}`, undefined, {
                            currency
                        }),
                        hint: reviewHint('price'),
                        inputMode: 'decimal'
                    })}
                    {renderText({
                        name: 'capacity',
                        label: t(`${ROOT}.${isByBed ? 'bedCapacity' : 'capacity'}`),
                        hint: reviewHint('capacity'),
                        inputMode: 'numeric'
                    })}
                    {renderText({
                        name: 'bedrooms',
                        label: t(`${ROOT}.bedrooms`),
                        hint: t(
                            `${ROOT}.${unitNoun === 'ROOM' ? 'roomBedroomsHint' : 'bedroomsHint'}`
                        ),
                        inputMode: 'numeric'
                    })}
                    <RadioGroup
                        locale={locale}
                        legend={t(`${ROOT}.bathroomKind.question`)}
                        value={values.bathroomKind}
                        error={fieldErrors.bathroomKind}
                        hint={
                            values.bathroomKind === 'SHARED'
                                ? t(`${ROOT}.bathroomKind.sharedHint`, undefined, {
                                      text: t('accommodations.units.card.sharedBathroom')
                                  })
                                : undefined
                        }
                        onValueChange={(value) =>
                            change({ bathroomKind: value === 'SHARED' ? 'SHARED' : 'PRIVATE' })
                        }
                    >
                        <Radio
                            value="PRIVATE"
                            label={t(`${ROOT}.bathroomKind.PRIVATE`)}
                        />
                        <Radio
                            value="SHARED"
                            label={t(`${ROOT}.bathroomKind.SHARED`)}
                        />
                    </RadioGroup>
                    {values.bathroomKind === 'PRIVATE'
                        ? renderText({
                              name: 'bathrooms',
                              label: t(`${ROOT}.bathrooms`),
                              inputMode: 'numeric'
                          })
                        : null}
                    {full(
                        <UnitGroupBeds
                            locale={locale}
                            prefix={PREFIX}
                            isByBed={isByBed}
                            beds={values.beds}
                            fieldErrors={fieldErrors}
                            onChange={(beds) => change({ beds })}
                        />
                    )}
                    {renderText({
                        name: 'areaM2',
                        label: t(`${ROOT}.area`),
                        inputMode: 'numeric',
                        optional: true
                    })}
                    {group === null
                        ? renderText({
                              name: 'unitCount',
                              label: t(`${ROOT}.unitCount.${words.gender}`),
                              hint: t(`${ROOT}.unitCountHint.${words.gender}`),
                              inputMode: 'numeric',
                              required: true
                          })
                        : null}
                    {full(
                        <Field
                            locale={locale}
                            idParts={{ prefix: PREFIX, name: 'description' }}
                            label={t(`${ROOT}.description`)}
                            error={fieldErrors.description}
                            optional
                        >
                            <Textarea
                                locale={locale}
                                limit={UNIT_GROUP_TEXT_LIMITS.description}
                                rows={4}
                                value={values.description}
                                onChange={({ target }) => change({ description: target.value })}
                            />
                        </Field>
                    )}
                </div>
            </EditorSection>

            <UnitGroupPhotos
                locale={locale}
                accommodationId={accommodationId}
                family={family}
                unitNoun={unitNoun}
                groupId={group?.id ?? null}
                idPrefix={PREFIX}
                onBusyChange={tellPhotoBusy}
            />
            <UnitGroupAmenities
                locale={locale}
                family={family}
                unitNoun={unitNoun}
                amenities={amenities}
                amenityIds={values.amenityIds}
                sharedAmenityIds={form.sharedAmenityIds}
                onChange={(amenityIds) => change({ amenityIds })}
            />

            {group ? (
                <UnitRows
                    locale={locale}
                    accommodationId={accommodationId}
                    family={family}
                    unitNoun={unitNoun}
                    groupId={group.id}
                    initialUnits={group.units}
                    publicationStatus={publicationStatus}
                    isPhotoBusy={isSavingPhotos}
                    onWorkChange={tellUnitWork}
                />
            ) : null}

            <EditorSaveBar
                locale={locale}
                isDirty={form.isDirty}
                onSave={form.save}
                onDiscard={form.discard}
                idPrefix={PREFIX}
            />
        </div>
    );
}
