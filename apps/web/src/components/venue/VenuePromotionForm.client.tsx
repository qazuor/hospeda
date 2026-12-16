import type { VenuePromotionListOutput } from '@repo/schemas';
import { OwnerPromotionDiscountTypeEnum } from '@repo/schemas';
import type { Dispatch, FormEventHandler, ReactNode, RefObject, SetStateAction } from 'react';
import { Button, Checkbox, Field, Select, Textarea, TextInput } from '@/components/account/ui';
import fieldStyles from '@/components/listing/editor/editor-fields.module.css';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { formatPromotionWindow } from '@/lib/venue/promotion-window';
import styles from './VenuePromotionsManager.module.css';

type VenueDiscountType = VenuePromotionListOutput['items'][number]['discountType'];

function parseVenueDiscountType(value: string): VenueDiscountType | null {
    if (value === OwnerPromotionDiscountTypeEnum.PERCENTAGE)
        return OwnerPromotionDiscountTypeEnum.PERCENTAGE;
    if (value === OwnerPromotionDiscountTypeEnum.FIXED) return OwnerPromotionDiscountTypeEnum.FIXED;
    if (value === OwnerPromotionDiscountTypeEnum.SPECIAL_OFFER)
        return OwnerPromotionDiscountTypeEnum.SPECIAL_OFFER;
    return null;
}

interface Props {
    readonly locale: SupportedLocale;
    readonly titleInputRef: RefObject<HTMLInputElement | null>;
    readonly onSubmit: FormEventHandler<HTMLFormElement>;
    readonly onCancel: () => void;
    readonly title: string;
    readonly setTitle: Dispatch<SetStateAction<string>>;
    readonly description: string;
    readonly setDescription: Dispatch<SetStateAction<string>>;
    readonly discountType: VenueDiscountType;
    readonly setDiscountType: Dispatch<SetStateAction<VenueDiscountType>>;
    readonly discountValue: string;
    readonly setDiscountValue: Dispatch<SetStateAction<string>>;
    readonly validFrom: string;
    readonly setValidFrom: (value: string) => void;
    readonly validUntil: string;
    readonly validUntilError: string | undefined;
    readonly setValidUntil: (value: string) => void;
    readonly offerError: string;
    readonly setOfferError: Dispatch<SetStateAction<string>>;
    readonly windowEnabled: boolean;
    readonly setWindowEnabled: Dispatch<SetStateAction<boolean>>;
    readonly windowWeekdays: number[];
    readonly setWindowWeekdays: Dispatch<SetStateAction<number[]>>;
    readonly windowStart: string;
    readonly setWindowStart: Dispatch<SetStateAction<string>>;
    readonly windowEnd: string;
    readonly setWindowEnd: Dispatch<SetStateAction<string>>;
    /** Whether the weekly window fieldset is offered (venue yes, experience no). Default `true`. */
    readonly showWindow?: boolean;
    /** HOS-2589: the «Para todos» / «Solo VIP» radio group, built by the manager. */
    readonly audienceField?: ReactNode;
}

/** Owner editor form for a venue or experience promotion (venue adds an optional weekly window). */
export function VenuePromotionForm({
    locale,
    titleInputRef,
    onSubmit,
    onCancel,
    title,
    setTitle,
    description,
    setDescription,
    discountType,
    setDiscountType,
    discountValue,
    setDiscountValue,
    validFrom,
    setValidFrom,
    validUntil,
    validUntilError,
    setValidUntil,
    offerError,
    setOfferError,
    windowEnabled,
    setWindowEnabled,
    windowWeekdays,
    setWindowWeekdays,
    windowStart,
    setWindowStart,
    windowEnd,
    setWindowEnd,
    showWindow = true,
    audienceField
}: Props) {
    const { t } = createTranslations(locale);
    return (
        <form
            className={styles.form}
            onSubmit={onSubmit}
        >
            <Field
                locale={locale}
                label={t('venue.owner.editor.promotionsManager.name')}
                required
            >
                <TextInput
                    ref={titleInputRef}
                    required
                    maxLength={200}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                />
            </Field>
            <Field
                locale={locale}
                label={t('venue.owner.editor.promotionsManager.discountType')}
                required
            >
                <Select
                    value={discountType}
                    onChange={(event) => {
                        const value = parseVenueDiscountType(event.target.value);
                        if (value) setDiscountType(value);
                    }}
                >
                    <option value="percentage">
                        {t('host.promotions.discountTypes.percentage', 'Porcentaje')}
                    </option>
                    <option value="fixed">
                        {t('host.promotions.discountTypes.fixed', 'Monto')}
                    </option>
                    <option value="special_offer">
                        {t('host.promotions.discountTypes.special_offer', 'Oferta especial')}
                    </option>
                </Select>
            </Field>
            {discountType === 'special_offer' ? (
                <Field
                    locale={locale}
                    label={t('host.promotions.specialOffer.label')}
                    required
                    hint={t('host.promotions.specialOffer.help')}
                    error={offerError || undefined}
                >
                    <Textarea
                        required
                        limit={1000}
                        locale={locale}
                        value={description}
                        onChange={(event) => {
                            setDescription(event.target.value);
                            setOfferError('');
                        }}
                    />
                </Field>
            ) : (
                <>
                    <Field
                        locale={locale}
                        label={t('venue.owner.editor.promotionsManager.value')}
                        required
                    >
                        <TextInput
                            required
                            type="number"
                            min="0"
                            max={discountType === 'percentage' ? 100 : undefined}
                            value={discountValue}
                            onChange={(event) => setDiscountValue(event.target.value)}
                        />
                    </Field>
                    <Field
                        locale={locale}
                        label={t('venue.owner.editor.promotionsManager.condition')}
                    >
                        <Textarea
                            limit={1000}
                            locale={locale}
                            value={description}
                            onChange={(event) => setDescription(event.target.value)}
                        />
                    </Field>
                </>
            )}
            <Field
                locale={locale}
                label={t('venue.owner.editor.promotionsManager.validFrom')}
                required
            >
                <TextInput
                    required
                    type="date"
                    value={validFrom}
                    onChange={(event) => setValidFrom(event.target.value)}
                />
            </Field>
            <Field
                locale={locale}
                label={t('venue.owner.editor.promotionsManager.validUntil')}
                error={validUntilError}
            >
                <TextInput
                    type="date"
                    value={validUntil}
                    onChange={(event) => setValidUntil(event.target.value)}
                />
            </Field>
            {showWindow ? (
                <fieldset className={fieldStyles.section}>
                    <legend>
                        {t(
                            'venue.owner.editor.promotionsManager.window.title',
                            'Solo en ciertos días y horas'
                        )}
                    </legend>
                    <Checkbox
                        label={t('venue.owner.editor.promotionsManager.window.enable')}
                        checked={windowEnabled}
                        onChange={(event) => setWindowEnabled(event.target.checked)}
                    />
                    {windowEnabled && (
                        <>
                            <div className={styles.weekdays}>
                                {[1, 2, 3, 4, 5, 6, 0].map((weekday, index) => (
                                    <Checkbox
                                        key={weekday}
                                        label={t(`venue.detail.promotions.window.days.${index}`)}
                                        checked={windowWeekdays.includes(weekday)}
                                        onChange={(event) =>
                                            setWindowWeekdays((current) =>
                                                event.target.checked
                                                    ? [...current, weekday]
                                                    : current.filter((day) => day !== weekday)
                                            )
                                        }
                                    />
                                ))}
                            </div>
                            <Field
                                locale={locale}
                                label={t('venue.owner.editor.promotionsManager.window.start')}
                            >
                                <TextInput
                                    type="time"
                                    value={windowStart}
                                    onChange={(event) => setWindowStart(event.target.value)}
                                />
                            </Field>
                            <Field
                                locale={locale}
                                label={t('venue.owner.editor.promotionsManager.window.end')}
                            >
                                <TextInput
                                    type="time"
                                    value={windowEnd}
                                    onChange={(event) => setWindowEnd(event.target.value)}
                                />
                            </Field>
                            {windowStart && windowEnd && windowEnd <= windowStart && (
                                <small className={fieldStyles.hint}>
                                    {t(
                                        'venue.owner.editor.promotionsManager.window.overnight',
                                        'Termina después de la medianoche, el día siguiente'
                                    )}
                                </small>
                            )}
                            {windowWeekdays.length > 0 && windowStart && windowEnd && (
                                <small className={fieldStyles.hint}>
                                    {formatPromotionWindow({
                                        window: {
                                            weekdays: windowWeekdays,
                                            startTime: windowStart,
                                            endTime: windowEnd
                                        },
                                        locale
                                    })}
                                </small>
                            )}
                        </>
                    )}
                    <small className={fieldStyles.hint}>
                        {t(
                            'venue.owner.editor.promotionsManager.window.eventsHint',
                            'Si es una entrada fija de tu agenda, cargala en Eventos. Acá va el beneficio.'
                        )}
                    </small>
                </fieldset>
            ) : null}
            {audienceField}
            <div className={styles.formActions}>
                <Button
                    type="submit"
                    variant="primary"
                >
                    {t('venue.owner.editor.promotionsManager.actions.save')}
                </Button>
                <Button
                    type="button"
                    variant="secondary"
                    onClick={onCancel}
                >
                    {t('common.cancel', 'Cancelar')}
                </Button>
            </div>
        </form>
    );
}
