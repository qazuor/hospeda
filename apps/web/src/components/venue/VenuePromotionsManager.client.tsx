/**
 * @file VenuePromotionsManager.client.tsx
 * @description Owner editor for the venue's own promotions (HOS-2705: and the experience's), on the kit
 * (HOS-2504): `Section`, `DataList` rows, `StatusPill`, `LockedState`,
 * `ConfirmDialog` through `useConfirm`, and the editor's auto-save chip.
 *
 * This is an `auto` section: every action persists itself, so each one reports
 * through `runRetryableEditorAutoSave`.
 */

import { AddIcon } from '@repo/icons';
import {
    LifecycleStatusEnum,
    OwnerPromotionDiscountTypeEnum,
    TouristAudienceEnum
} from '@repo/schemas';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { runRetryableEditorAutoSave } from '@/components/account/editor-shell/editor-auto-save-signal';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { EmptyState } from '@/components/account/ui/EmptyState';
import { ErrorState } from '@/components/account/ui/ErrorState';
import { LockedState } from '@/components/account/ui/LockedState';
import { Section } from '@/components/account/ui/Section';
import { Skeleton } from '@/components/account/ui/Skeleton';
import { useConfirm } from '@/components/account/ui/use-confirm';
import { LimitAddonOfferAlert } from '@/components/billing/LimitAddonOfferAlert.client';
import { isUnlimitedLimit } from '@/components/billing/plan-card-delta';
import {
    type PromotionAudience,
    PromotionAudienceField
} from '@/components/host/PromotionAudienceField';
import type { ApiError } from '@/lib/api/types';
import { buildLimitReachedPayloadFromDetails } from '@/lib/billing-limit-error';
import { getEntitlementsCached } from '@/lib/entitlements-cache';
import { zodIssuesToFieldErrors } from '@/lib/forms/field-errors';
import { sectionHelpId } from '@/lib/help/section-help-id';
import type { SupportedLocale } from '@/lib/i18n';
import { createT, createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { listVipPausedTitles } from '@/lib/promotions/vip-paused';
import { buildUrl } from '@/lib/urls';
import {
    resolveVenuePromotionLimitPlanName,
    type VenuePromotionLimitPlanOption
} from '@/lib/venue/section-upsell-plan';
import { type PromotionRow, toDateInputValue } from './promotion-lifecycle';
import {
    omitAudience,
    type PromotionsVertical,
    VERTICAL_PROMOTIONS,
    windowFields
} from './promotions-vertical';
import { VenuePromotionForm } from './VenuePromotionForm.client';
import { VenuePromotionList } from './VenuePromotionList.client';
import styles from './VenuePromotionsManager.module.css';

export { resolvePromotionLifecycleState } from './promotion-lifecycle';

type VenueDiscountType = PromotionRow['discountType'];

interface Props {
    /** The listing's vertical; venue by default. */
    readonly vertical?: PromotionsVertical;
    /** HOS-2589: X and the VIP plan name from the tourist catalog (SSR); `null` if unreadable. */
    readonly freeQuota?: number | null;
    readonly vipPlanName?: string | null;
    readonly listingId: string;
    readonly locale: SupportedLocale;
    readonly sectionState: 'locked' | 'available';
    readonly upsellPlanName: string | null;
    readonly limitPlanOptions: readonly VenuePromotionLimitPlanOption[];
}

/** Owner editor for a listing's own promotions (venue or experience). */
export function VenuePromotionsManager({
    vertical = 'venue',
    listingId,
    locale,
    sectionState,
    upsellPlanName,
    limitPlanOptions,
    freeQuota = null,
    vipPlanName = null
}: Props) {
    const { t } = createTranslations(locale);
    const { api: getApi, schema: createSchema, hasWindow } = VERTICAL_PROMOTIONS[vertical];
    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });
    const titleInputRef = useRef<HTMLInputElement>(null);
    const [items, setItems] = useState<readonly PromotionRow[]>([]);
    const [activeCount, setActiveCount] = useState(0);
    const [maxActive, setMaxActive] = useState(0);
    const limitUpsellPlanName = resolveVenuePromotionLimitPlanName({
        options: limitPlanOptions,
        maxActive
    });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [editing, setEditing] = useState<PromotionRow | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [discountType, setDiscountType] = useState<VenueDiscountType>(
        OwnerPromotionDiscountTypeEnum.PERCENTAGE
    );
    const [discountValue, setDiscountValue] = useState('');
    const [validFrom, setValidFrom] = useState('');
    const [validUntil, setValidUntil] = useState('');
    const [windowEnabled, setWindowEnabled] = useState(false);
    const [windowWeekdays, setWindowWeekdays] = useState<number[]>([]);
    const [windowStart, setWindowStart] = useState('');
    const [windowEnd, setWindowEnd] = useState('');
    const [message, setMessage] = useState('');
    const [messageTone, setMessageTone] = useState<'info' | 'danger'>('info');
    const [limitError, setLimitError] = useState<{
        readonly details: unknown;
        readonly message: string;
    } | null>(null);
    const [offerError, setOfferError] = useState('');
    const [validUntilError, setValidUntilError] = useState<string>();
    const [now, setNow] = useState<number | null>(null);
    // HOS-2589: who sees it, and whether the plan lets the owner pick «Solo VIP».
    const [audience, setAudience] = useState<PromotionAudience>(TouristAudienceEnum.PLUS);
    const [initialAudience, setInitialAudience] = useState<PromotionAudience>(
        TouristAudienceEnum.PLUS
    );
    const [vipOnlyAllowed, setVipOnlyAllowed] = useState(false);
    useEffect(() => {
        let cancelled = false;
        const check = async (): Promise<void> => {
            const effectiveSet = await getEntitlementsCached({ vertical });
            if (cancelled) return;
            setVipOnlyAllowed(
                !effectiveSet.failed && (effectiveSet.entitlements.vip_only_promotions ?? 0) > 0
            );
        };
        void check();
        return () => {
            cancelled = true;
        };
    }, [vertical]);

    useEffect(() => setNow(Date.now()), []);

    const lockedMessage = () =>
        upsellPlanName
            ? t(
                  'venue.owner.editor.promotionsManager.locked',
                  'Disponible desde el plan {{plan}}.',
                  { plan: upsellPlanName }
              )
            : t(
                  'venue.owner.editor.promotionsManager.lockedNoPlan',
                  'Las promociones todavía no están disponibles para tu plan.'
              );

    const apiErrorMessage = (apiError: ApiError): string => {
        if (apiError.status === 403 && apiError.code === 'LIMIT_REACHED') {
            return buildLimitReachedPayloadFromDetails({ details: apiError.details, locale })
                .message;
        }
        if (apiError.code === 'ENTITLEMENT_REQUIRED') return lockedMessage();
        return t(
            apiError.message,
            'No se pudo completar la acción. Revisá los datos e intentá de nuevo.'
        );
    };

    const load = useCallback(async () => {
        setLoading(true);
        const result = await getApi().list({ id: listingId });
        if (result.ok) {
            setItems(result.data.items);
            setActiveCount(result.data.meta.activeCount);
            setMaxActive(result.data.meta.maxActive);
            setError(false);
        } else setError(true);
        setLoading(false);
    }, [getApi, listingId]);

    useEffect(() => {
        void load();
    }, [load]);

    useEffect(() => {
        if (formOpen) titleInputRef.current?.focus();
    }, [formOpen]);

    const resetForm = () => {
        setEditing(null);
        setTitle('');
        setDescription('');
        setDiscountValue('');
        setValidFrom('');
        setValidUntil('');
        setWindowEnabled(false);
        setWindowWeekdays([]);
        setWindowStart('');
        setWindowEnd('');
        setAudience(TouristAudienceEnum.PLUS);
        setInitialAudience(TouristAudienceEnum.PLUS);
        setFormOpen(false);
        setMessage('');
        setOfferError('');
        setValidUntilError(undefined);
    };

    const openEdit = (item: PromotionRow) => {
        if (sectionState === 'locked') {
            notify(lockedMessage(), 'info');
            return;
        }
        setEditing(item);
        setValidUntilError(undefined);
        setTitle(item.title);
        setDescription(item.description ?? '');
        setDiscountType(item.discountType);
        setDiscountValue(item.discountValue === null ? '' : String(item.discountValue));
        setValidFrom(toDateInputValue(item.validFrom));
        setValidUntil(item.validUntil ? toDateInputValue(item.validUntil) : '');
        setWindowEnabled(item.window != null);
        setWindowWeekdays(item.window?.weekdays ?? []);
        setWindowStart(item.window?.startTime ?? '');
        setWindowEnd(item.window?.endTime ?? '');
        const stored =
            item.touristAudience === TouristAudienceEnum.VIP
                ? TouristAudienceEnum.VIP
                : TouristAudienceEnum.PLUS;
        setAudience(stored);
        setInitialAudience(stored);
        setFormOpen(true);
    };

    const notify = (text: string, tone: 'info' | 'danger') => {
        setMessageTone(tone);
        setMessage(text);
    };

    const reportActionError = (apiError: ApiError): string => {
        const errorText = apiErrorMessage(apiError);
        if (apiError.status === 403 && apiError.code === 'LIMIT_REACHED') {
            setLimitError({
                details: apiError.details ?? {
                    limitKey: 'max_active_promotions',
                    currentCount: activeCount,
                    maxAllowed: maxActive
                },
                message: errorText
            });
            setMessage('');
            setOfferError('');
        } else {
            setLimitError(null);
            notify(errorText, 'danger');
        }
        return errorText;
    };

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setLimitError(null);
        const body = {
            title,
            description: discountType === 'special_offer' ? null : description,
            discountType,
            ...(discountType === 'special_offer'
                ? { specialOfferText: description }
                : { discountValue: Number(discountValue) }),
            validFrom,
            validUntil: validUntil || null,
            ...windowFields(
                hasWindow,
                windowEnabled
                    ? { weekdays: windowWeekdays, startTime: windowStart, endTime: windowEnd }
                    : null
            ),
            touristAudience: audience
        };
        // AC-2: «Para todos» always stores plus; an unchanged «Solo VIP» on edit is
        // not re-sent, so a paused one stays editable without the key (D-8).
        const keepsVip =
            editing !== null &&
            audience === TouristAudienceEnum.VIP &&
            initialAudience === TouristAudienceEnum.VIP;
        const parsed = createSchema.safeParse(body);
        if (!parsed.success) {
            const { validUntil: dateError } = zodIssuesToFieldErrors(
                parsed.error.issues,
                createT(locale)
            );
            setValidUntilError(dateError);
            if (dateError && parsed.error.issues.every((issue) => issue.path[0] === 'validUntil')) {
                setMessage('');
                return;
            }
            notify(
                t(
                    'venue.owner.editor.promotionsManager.invalid',
                    'Revisá los campos del formulario.'
                ),
                'danger'
            );
            return;
        }
        const promotionId = editing?.id;
        await runRetryableEditorAutoSave({
            save: async () => {
                const result = promotionId
                    ? await getApi().update({
                          id: listingId,
                          promotionId,
                          body: keepsVip ? omitAudience(parsed.data) : parsed.data
                      })
                    : await getApi().create({ id: listingId, body: parsed.data });
                if (!result.ok) {
                    const errorText = reportActionError(result.error);
                    if (discountType === 'special_offer' && result.error.code !== 'LIMIT_REACHED') {
                        setOfferError(errorText);
                    }
                    return false;
                }
                // The retry of a failed save re-runs this too, so the list and
                // the form catch up whichever attempt succeeds.
                await load();
                resetForm();
                notify(
                    t(
                        'venue.owner.editor.promotionsManager.cacheNotice',
                        'Puede tardar unos minutos en verse en la ficha.'
                    ),
                    'info'
                );
                return true;
            }
        });
    };

    const changeState = async (item: PromotionRow, state: LifecycleStatusEnum) => {
        setLimitError(null);
        if (state === LifecycleStatusEnum.ACTIVE && sectionState === 'locked') {
            notify(lockedMessage(), 'info');
            return;
        }
        await runRetryableEditorAutoSave({
            save: async () => {
                const result = await getApi().patch({
                    id: listingId,
                    promotionId: item.id,
                    body: { lifecycleState: state }
                });
                if (!result.ok) {
                    reportActionError(result.error);
                    return false;
                }
                await load();
                return true;
            }
        });
    };

    const remove = async (item: PromotionRow) => {
        setLimitError(null);
        const confirmed = await askConfirm({
            title: t('venue.owner.editor.promotionsManager.deleteTitle', 'Borrar promoción'),
            description: t('host.promotions.actions.confirmDelete'),
            confirmLabel: t('venue.owner.editor.promotionsManager.actions.delete'),
            cancelLabel: t('common.cancel', 'Cancelar')
        });
        if (!confirmed) return;
        await runRetryableEditorAutoSave({
            save: async () => {
                const result = await getApi().remove({
                    id: listingId,
                    promotionId: item.id
                });
                if (!result.ok) {
                    reportActionError(result.error);
                    return false;
                }
                await load();
                return true;
            }
        });
    };

    // HOS-2589 D-8 / AC-36: the in-app notice of the «Solo VIP» pause.
    const { titles: vipPausedTitles } = listVipPausedTitles({ items });

    return (
        <Section
            title={t('venue.owner.editor.promotionsManager.title', 'Promociones')}
            helpId={sectionHelpId({ vertical, slug: 'promociones' })}
        >
            <div className={styles.stack}>
                {vipPausedTitles.length > 0 ? (
                    <Alert
                        locale={locale}
                        tone="warning"
                        title={t('host.promotions.vipPaused.title')}
                    >
                        {t('host.promotions.vipPaused.body', undefined, {
                            titles: vipPausedTitles.join(', ')
                        })}
                    </Alert>
                ) : null}
                <p className={styles.count}>
                    {isUnlimitedLimit({ value: maxActive })
                        ? t(
                              'venue.owner.editor.promotionsManager.unlimitedCount',
                              'Promociones activas: {{count}} · sin tope',
                              { count: activeCount }
                          )
                        : t(
                              'venue.owner.editor.promotionsManager.count',
                              'Promociones activas: {{count}} / {{max}}',
                              { count: activeCount, max: maxActive }
                          )}
                </p>
                {sectionState === 'locked' &&
                    (upsellPlanName ? (
                        <LockedState
                            locale={locale}
                            reason={{
                                kind: 'plan',
                                feature: t(
                                    'venue.owner.editor.promotionsManager.title',
                                    'Promociones'
                                ),
                                description: lockedMessage(),
                                plans: [{ name: upsellPlanName }],
                                plansHref: buildUrl({
                                    locale,
                                    path: PRICING_PAGE_PATH_BY_AUDIENCE[vertical]
                                })
                            }}
                        />
                    ) : (
                        <Alert
                            locale={locale}
                            tone="info"
                        >
                            {lockedMessage()}
                        </Alert>
                    ))}
                {/* Owner decision 18: locked promotions are view + pause only. */}
                {sectionState === 'locked' && items.length > 0 ? (
                    <Alert
                        locale={locale}
                        tone="info"
                    >
                        {t('venue.owner.editor.promotionsManager.lockedExisting')}
                    </Alert>
                ) : null}
                {!loading &&
                    !limitError &&
                    sectionState === 'available' &&
                    !isUnlimitedLimit({ value: maxActive }) &&
                    activeCount >= maxActive && (
                        <LimitAddonOfferAlert
                            locale={locale}
                            vertical={vertical}
                            details={{
                                limitKey: 'max_active_promotions',
                                currentCount: activeCount,
                                maxAllowed: maxActive
                            }}
                            message={
                                limitUpsellPlanName
                                    ? t(
                                          'venue.owner.editor.promotionsManager.limitReached',
                                          'Alcanzaste el tope. El plan {{plan}} permite más promociones.',
                                          { plan: limitUpsellPlanName }
                                      )
                                    : t(
                                          'venue.owner.editor.promotionsManager.limitReachedNoPlan',
                                          'Alcanzaste el tope de promociones de tu plan.'
                                      )
                            }
                        />
                    )}
                {loading ? (
                    <Skeleton
                        locale={locale}
                        lines={3}
                    />
                ) : error ? (
                    <ErrorState
                        locale={locale}
                        onRetry={load}
                    />
                ) : items.length === 0 ? (
                    <EmptyState
                        variant="compact"
                        title={t(
                            'venue.owner.editor.promotionsManager.empty',
                            'Todavía no cargaste promociones.'
                        )}
                    />
                ) : (
                    <VenuePromotionList
                        locale={locale}
                        items={items}
                        now={now}
                        sectionState={sectionState}
                        onEdit={openEdit}
                        onActivate={(item) => void changeState(item, LifecycleStatusEnum.ACTIVE)}
                        onPause={(item) => void changeState(item, LifecycleStatusEnum.INACTIVE)}
                        onDelete={(item) => void remove(item)}
                    />
                )}
                {sectionState === 'available' && (
                    <div>
                        <Button
                            variant="primary"
                            disabled={activeCount >= maxActive}
                            onClick={() => setFormOpen(true)}
                        >
                            <AddIcon
                                size="sm"
                                aria-hidden="true"
                            />
                            {t('venue.owner.editor.promotionsManager.create', 'Agregar promoción')}
                        </Button>
                    </div>
                )}
                {limitError ? (
                    <LimitAddonOfferAlert
                        locale={locale}
                        vertical={vertical}
                        tone="danger"
                        details={limitError.details}
                        message={limitError.message}
                    />
                ) : message ? (
                    <Alert
                        locale={locale}
                        tone={messageTone}
                    >
                        {message}
                    </Alert>
                ) : null}
                {(formOpen || editing) && (
                    <VenuePromotionForm
                        locale={locale}
                        titleInputRef={titleInputRef}
                        onSubmit={(event) => void submit(event)}
                        onCancel={resetForm}
                        title={title}
                        setTitle={setTitle}
                        description={description}
                        setDescription={setDescription}
                        discountType={discountType}
                        setDiscountType={setDiscountType}
                        discountValue={discountValue}
                        setDiscountValue={setDiscountValue}
                        validFrom={validFrom}
                        setValidFrom={(value) => {
                            setValidFrom(value);
                            setValidUntilError(undefined);
                        }}
                        validUntil={validUntil}
                        validUntilError={validUntilError}
                        setValidUntil={(value) => {
                            setValidUntil(value);
                            setValidUntilError(undefined);
                        }}
                        offerError={offerError}
                        setOfferError={setOfferError}
                        windowEnabled={windowEnabled}
                        setWindowEnabled={setWindowEnabled}
                        windowWeekdays={windowWeekdays}
                        setWindowWeekdays={setWindowWeekdays}
                        windowStart={windowStart}
                        setWindowStart={setWindowStart}
                        windowEnd={windowEnd}
                        setWindowEnd={setWindowEnd}
                        showWindow={hasWindow}
                        audienceField={
                            <PromotionAudienceField
                                locale={locale}
                                t={t}
                                name={`${vertical}-promotion-touristAudience`}
                                value={audience}
                                onChange={setAudience}
                                freeQuota={freeQuota}
                                vipPlanName={vipPlanName}
                                vipOnlyAllowed={vipOnlyAllowed}
                                plansHref={buildUrl({
                                    locale,
                                    path: PRICING_PAGE_PATH_BY_AUDIENCE[vertical]
                                })}
                                vertical={vertical}
                            />
                        }
                    />
                )}
                {confirmDialog}
            </div>
        </Section>
    );
}
