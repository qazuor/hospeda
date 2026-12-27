/**
 * @file UnitListingCreateForm.client.tsx
 * @description The short form that creates the draft of a complex or hotel
 * (HOS-55 US-1). It asks neither capacity, rooms, bathrooms nor price: those
 * are loaded per unit and derived.
 */

import {
    AccommodationCreateDraftHttpSchema,
    type AccommodationTypeEnum,
    PLANNED_UNIT_COUNT_MAX
} from '@repo/schemas';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Field } from '@/components/account/ui/Field';
import { Radio, RadioGroup } from '@/components/account/ui/Radio';
import { Textarea } from '@/components/account/ui/Textarea';
import { TextInput } from '@/components/account/ui/TextInput';
import type { SelectableItem } from '@/components/form/SearchableSelect.client';
import { SearchableSelect } from '@/components/form/SearchableSelect.client';
import { hostOnboardingDraftApi } from '@/lib/api/endpoints-host-onboarding';
import type { ApiError } from '@/lib/api/types';
import { withLimitAddonOffer } from '@/lib/billing/limit-addon-offer';
import { buildLimitReachedPayloadFromDetails } from '@/lib/billing-limit-error';
import { buildFieldId } from '@/lib/forms/build-field-id';
import { useZodForm } from '@/lib/forms/use-zod-form';
import { buildCityNotFoundHref, loadPublishCityItems } from '@/lib/host/publish-city-picker';
import { refreshSessionFromDatabase } from '@/lib/host/refresh-session-from-database';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import styles from './PublishKindChooser.module.css';
import {
    buildUnitListingDraft,
    COMPLEX_UNIT_NOUNS,
    type ComplexUnitNoun,
    type CreatedUnitDraft,
    HOTEL_TYPES,
    type UnitFamily
} from './publish-kind';

/** Props of {@link UnitListingCreateForm}. */
export interface UnitListingCreateFormProps {
    /** Active UI locale. */
    readonly locale: SupportedLocale;
    /** API base URL. */
    readonly apiUrl: string;
    /** What is being created. What was typed survives a change. */
    readonly family: UnitFamily;
    /** Called once the draft exists. */
    readonly onCreated: (draft: CreatedUnitDraft) => void;
}

const ID_PREFIX = 'unit-listing';
const NAME_MAX_LENGTH = 100;
const SUMMARY_MAX_LENGTH = 300;

/**
 * The form of a complex or hotel.
 *
 * @param props - See {@link UnitListingCreateFormProps}
 * @returns A `<form>`
 */
export function UnitListingCreateForm({
    locale,
    apiUrl,
    family,
    onCreated
}: UnitListingCreateFormProps) {
    const { t } = createTranslations(locale);
    const isHotel = family === 'HOTEL';

    const [name, setName] = useState('');
    const [summary, setSummary] = useState('');
    const [unitCount, setUnitCount] = useState('');
    const [complexNoun, setComplexNoun] = useState<ComplexUnitNoun | undefined>(undefined);
    const [hotelType, setHotelType] = useState<AccommodationTypeEnum | undefined>(undefined);
    const [city, setCity] = useState<SelectableItem | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    // Synchronous double-submit lock: two submits before a render both read the
    // same `isSubmitting` (HOS-2745).
    const submitLockRef = useRef(false);

    // No toast: the focus goes to the first wrong field, which reads its error.
    const { fieldErrors, formError, validate, handleApiError, clearError, setFormError } =
        useZodForm({
            schema: AccommodationCreateDraftHttpSchema,
            t,
            fieldIdPrefix: ID_PREFIX,
            validationToast: false
        });

    const cityNotFoundHref = useMemo(() => buildCityNotFoundHref({ locale, t }), [locale, t]);

    async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
        event.preventDefault();
        if (submitLockRef.current) return;
        submitLockRef.current = true;
        setFormError(null);
        try {
            await createDraft();
        } catch {
            setFormError(t('accommodation-units.create.form.submitError'));
        } finally {
            submitLockRef.current = false;
            setIsSubmitting(false);
        }
    }

    async function showApiError(error: ApiError): Promise<void> {
        if (error.status === 0 || error.status === 408) {
            setFormError(t('host.miniForm.errors.network'));
            return;
        }
        if (error.status === 503) {
            setFormError(t('host.miniForm.errors.serviceUnavailable'));
            return;
        }
        if (error.status === 403 && error.code === 'LIMIT_REACHED') {
            const { details } = error;
            const payload = await withLimitAddonOffer({
                payload: buildLimitReachedPayloadFromDetails({ details, locale }),
                details,
                locale
            });
            addToast({
                type: 'error',
                message: payload.message,
                action: payload.action,
                secondaryAction: payload.secondaryAction
            });
            return;
        }
        handleApiError(error, t('accommodation-units.create.form.submitError'));
    }

    async function createDraft(): Promise<void> {
        const parsed = validate(
            buildUnitListingDraft({
                family,
                complexNoun,
                hotelType,
                name,
                summary,
                destinationId: city?.id ?? '',
                unitCount
            })
        );
        if (!parsed.success) return;

        setIsSubmitting(true);
        const result = await hostOnboardingDraftApi.start({ draft: parsed.data });
        if (!result.ok) {
            await showApiError(result.error);
            return;
        }
        // The creation may have granted the HOST role; the editor needs it in the session.
        await refreshSessionFromDatabase({ apiUrl });
        const accommodationId = result.data?.accommodationId;
        if (!accommodationId) {
            setFormError(t('host.miniForm.errors.missingId'));
            return;
        }
        onCreated({
            accommodationId,
            name: parsed.data.name,
            unitNoun: parsed.data.unitNoun ?? 'ROOM'
        });
    }

    const chooseError = t('accommodation-units.create.chooseToContinue');

    return (
        <form
            className="form form--card"
            noValidate
            onSubmit={(event) => {
                void handleSubmit(event);
            }}
        >
            <Field
                label={t('accommodation-units.create.form.name')}
                locale={locale}
                idParts={{ prefix: ID_PREFIX, name: 'name' }}
                error={fieldErrors.name}
                required
            >
                <TextInput
                    value={name}
                    maxLength={NAME_MAX_LENGTH}
                    placeholder={t(
                        isHotel
                            ? 'accommodation-units.create.form.namePlaceholderHotel'
                            : 'accommodation-units.create.form.namePlaceholderComplex'
                    )}
                    onChange={(event) => {
                        setName(event.target.value);
                        clearError('name');
                    }}
                />
            </Field>

            {isHotel ? (
                <RadioGroup
                    key="hotel"
                    locale={locale}
                    legend={t('accommodation-units.create.form.whatIsIt')}
                    error={fieldErrors.type ? chooseError : undefined}
                    value={hotelType ?? ''}
                    onValueChange={(value) => {
                        setHotelType(HOTEL_TYPES.find((type) => type === value));
                        clearError('type');
                    }}
                >
                    <div className={styles.options}>
                        {HOTEL_TYPES.map((type, index) => (
                            <Radio
                                key={type}
                                id={
                                    index === 0
                                        ? buildFieldId({ prefix: ID_PREFIX, name: 'type' })
                                        : undefined
                                }
                                value={type}
                                label={t(`host.miniForm.types.${type}`)}
                            />
                        ))}
                    </div>
                </RadioGroup>
            ) : (
                <RadioGroup
                    key="complex"
                    locale={locale}
                    legend={t('accommodation-units.create.form.whatDoYouRent')}
                    error={fieldErrors.unitNoun ? chooseError : undefined}
                    value={complexNoun ?? ''}
                    onValueChange={(value) => {
                        setComplexNoun(COMPLEX_UNIT_NOUNS.find((noun) => noun === value));
                        clearError('unitNoun');
                    }}
                >
                    <div className={styles.options}>
                        {COMPLEX_UNIT_NOUNS.map((noun, index) => (
                            <Radio
                                key={noun}
                                id={
                                    index === 0
                                        ? buildFieldId({ prefix: ID_PREFIX, name: 'unitNoun' })
                                        : undefined
                                }
                                value={noun}
                                label={t(`accommodation-units.create.form.nouns.${noun}`)}
                            />
                        ))}
                    </div>
                </RadioGroup>
            )}

            <div className="form-field">
                <SearchableSelect
                    locale={locale}
                    inputId={buildFieldId({ prefix: ID_PREFIX, name: 'destinationId' })}
                    label={t('host.form.sections.ubicacion.cityPicker.label')}
                    value={city}
                    onChange={(item) => {
                        setCity(item);
                        clearError('destinationId');
                    }}
                    loadItems={loadPublishCityItems}
                    minQueryLength={2}
                    placeholder={t('host.form.sections.ubicacion.cityPicker.placeholder')}
                    loadingLabel={t('host.form.sections.ubicacion.cityPicker.loading')}
                    emptyLabel={t('host.form.sections.ubicacion.cityPicker.empty')}
                    error={fieldErrors.destinationId ?? null}
                    required
                    testId="unit-listing-city"
                    footer={
                        <a
                            href={cityNotFoundHref}
                            className="combobox__helper-link"
                        >
                            {t('host.form.sections.ubicacion.cityPicker.notFoundLink')}
                        </a>
                    }
                />
            </div>

            <Field
                label={t(
                    isHotel
                        ? 'accommodation-units.create.form.roomCount'
                        : 'accommodation-units.create.form.unitCount'
                )}
                hint={t(
                    isHotel
                        ? 'accommodation-units.create.form.roomCountHint'
                        : 'accommodation-units.create.form.unitCountHint'
                )}
                locale={locale}
                idParts={{ prefix: ID_PREFIX, name: 'plannedUnitCount' }}
                error={fieldErrors.plannedUnitCount}
                required
            >
                <TextInput
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={PLANNED_UNIT_COUNT_MAX}
                    step={1}
                    className={styles.count}
                    value={unitCount}
                    onChange={(event) => {
                        setUnitCount(event.target.value);
                        clearError('plannedUnitCount');
                    }}
                />
            </Field>

            <Field
                label={t('accommodation-units.create.form.summary')}
                hint={t('accommodation-units.create.form.summaryHint')}
                locale={locale}
                idParts={{ prefix: ID_PREFIX, name: 'summary' }}
                error={fieldErrors.summary}
                required
            >
                <Textarea
                    locale={locale}
                    limit={SUMMARY_MAX_LENGTH}
                    rows={3}
                    value={summary}
                    onChange={(event) => {
                        setSummary(event.target.value);
                        clearError('summary');
                    }}
                />
            </Field>

            {formError && (
                <p
                    className="form-error-banner"
                    role="alert"
                >
                    {formError}
                </p>
            )}

            <div className="form-actions">
                <Button
                    type="submit"
                    variant="accent"
                    size="lg"
                    loading={isSubmitting}
                >
                    {isSubmitting
                        ? t('accommodation-units.create.form.submitting')
                        : t('accommodation-units.create.form.submit')}
                </Button>
            </div>
        </form>
    );
}
