import { PackageIcon } from '@repo/icons';
import type { OwnerRecurringAddon } from '@repo/schemas';
import {
    AddonWithdrawalResponseSchema,
    OwnerRecurringAddonsQuerySchema,
    OwnerRecurringAddonsResponseSchema
} from '@repo/schemas';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { DataList } from '@/components/account/ui/DataList';
import { EmptyState } from '@/components/account/ui/EmptyState';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { ListRow } from '@/components/account/ui/ListRow';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import { translateApiError, visibleApiMessage } from '@/lib/api-errors';
import { getAddonName } from '@/lib/billing/addon-purchase';
import {
    type AddonPurchaseSettledDetail,
    onAddonPurchaseSettled,
    SETTLED_REREAD_INTERVAL_MS,
    SETTLED_REREAD_MAX_ATTEMPTS
} from '@/lib/billing/addon-purchase-settled';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './RecurringAddonWithdrawal.module.css';

/** Owner controls for live recurring addons. All personal data loads in this island. */
export function RecurringAddonWithdrawal({
    locale,
    listingId,
    purchaseBelow = false,
    needsActiveSubscription = false,
    awaitingPurchase = false
}: {
    readonly locale: SupportedLocale;
    readonly listingId: string | null;
    /**
     * True when the page renders the add-on purchase sections right below this list
     * (HOS-2698). The empty state then points there instead of sending the owner to
     * «Suscripción». @default false
     */
    readonly purchaseBelow?: boolean;
    /**
     * True when the subscriptions were read but none can take an add-on (HOS-2698). The empty
     * state then says the subscription must be active and points to «Plan» with a copy that
     * matches, instead of the generic «Ver suscripciones y complementos» loop. @default false
     */
    readonly needsActiveSubscription?: boolean;
    /**
     * True when the page is the return from a checkout (HOS-2974). The activation is async, so
     * the first read can precede it: the empty state is replaced by a «processing» line until
     * the purchased add-on is listed as ACTIVE. After the purchase island announces its wait
     * ended, the list is re-read (bounded, with a pause) until that happens.
     * @default false
     */
    readonly awaitingPurchase?: boolean;
}) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const [items, setItems] = useState<readonly OwnerRecurringAddon[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [confirmId, setConfirmId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [withdrawn, setWithdrawn] = useState(false);
    const [awaiting, setAwaiting] = useState(awaitingPurchase);
    const [slow, setSlow] = useState(false);
    const [reloadTick, setReloadTick] = useState(0);
    const settleRef = useRef<AddonPurchaseSettledDetail | null>(null);
    const rereadAttemptsRef = useRef(0);
    const rereadTimerRef = useRef<number | null>(null);
    const confirmButtonRef = useRef<HTMLButtonElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const statusRef = useRef<HTMLParagraphElement>(null);
    const focusReturnIdRef = useRef<string | null>(null);
    const restoreTriggerFocusRef = useRef(false);
    const focusWithdrawalStatusRef = useRef(false);

    useLayoutEffect(() => {
        if (confirmId) confirmButtonRef.current?.focus();
        else if (restoreTriggerFocusRef.current) {
            triggerRef.current?.focus();
            restoreTriggerFocusRef.current = false;
        }
    }, [confirmId]);

    useLayoutEffect(() => {
        if (focusWithdrawalStatusRef.current && withdrawn) {
            statusRef.current?.focus();
            focusWithdrawalStatusRef.current = false;
        }
    });

    // HOS-2974: the purchase island reports the end of its wait; the list is read again.
    useEffect(() => {
        if (!awaitingPurchase) return;
        return onAddonPurchaseSettled({
            listener: (detail) => {
                settleRef.current = detail;
                rereadAttemptsRef.current = 0;
                setReloadTick((value) => value + 1);
            }
        });
    }, [awaitingPurchase]);

    useEffect(
        () => () => {
            if (rereadTimerRef.current !== null) window.clearTimeout(rereadTimerRef.current);
        },
        []
    );

    /**
     * The purchase island stopping its wait does not mean the activation landed (staging:
     * ACTIVE 33s after the poll gave up), so the list stays «processing» and is read again
     * until the purchased instance is ACTIVE in it, up to a bound.
     */
    function settleAfterRead({ listed }: { readonly listed: readonly OwnerRecurringAddon[] }) {
        const settle = settleRef.current;
        if (!settle) return;
        const found =
            settle.outcome === 'CLOSED' ||
            (settle.instanceId
                ? listed.some(
                      (item) =>
                          item.addonInstanceId === settle.instanceId && item.status === 'ACTIVE'
                  )
                : !listed.some((item) => item.status === 'PENDING_AUTHORIZATION'));
        if (found) {
            settleRef.current = null;
            setAwaiting(false);
            return;
        }
        if (rereadAttemptsRef.current >= SETTLED_REREAD_MAX_ATTEMPTS) {
            settleRef.current = null;
            setAwaiting(false);
            setSlow(true);
            return;
        }
        rereadAttemptsRef.current += 1;
        rereadTimerRef.current = window.setTimeout(
            () => setReloadTick((value) => value + 1),
            SETTLED_REREAD_INTERVAL_MS
        );
    }

    // biome-ignore lint/correctness/useExhaustiveDependencies: reloadTick re-reads the list on purpose
    useEffect(() => {
        let active = true;
        const query = OwnerRecurringAddonsQuerySchema.safeParse(listingId ? { listingId } : {});
        if (!query.success) {
            setError(t('billing.addonPurchase.recurringAddons.invalidListing'));
            setLoading(false);
            return () => {
                active = false;
            };
        }
        void billingAddonApi
            .listRecurringAddons(query.data)
            .then((result) => {
                if (!active) return;
                if (result.ok) {
                    const parsed = OwnerRecurringAddonsResponseSchema.safeParse(result.data);
                    if (parsed.success) {
                        setItems(parsed.data.items.filter((item) => item.status === 'ACTIVE'));
                        settleAfterRead({ listed: parsed.data.items });
                    } else setError(t('billing.addonPurchase.recurringAddons.loadError'));
                } else
                    setError(
                        visibleApiMessage({ error: result.error }) ??
                            t('billing.addonPurchase.recurringAddons.loadError')
                    );
                setLoading(false);
            })
            .catch(() => {
                if (active) {
                    setError(t('billing.addonPurchase.recurringAddons.loadError'));
                    setLoading(false);
                }
            });
        return () => {
            active = false;
        };
    }, [listingId, t, reloadTick]);

    async function confirmWithdrawal({
        instanceId
    }: {
        readonly instanceId: string;
    }): Promise<void> {
        setBusy(true);
        setError(null);
        try {
            const result = await billingAddonApi.withdrawAddon({ instanceId });
            if (!result.ok) {
                setError(
                    result.error.status === 404 || result.error.status === 409
                        ? translateApiError({
                              error: result.error,
                              locale,
                              fallback: result.error.message
                          })
                        : t('billing.addonPurchase.recurringAddons.withdrawError')
                );
                return;
            }
            if (!AddonWithdrawalResponseSchema.safeParse(result.data).success) {
                setError(t('billing.addonPurchase.recurringAddons.withdrawError'));
                return;
            }
            focusWithdrawalStatusRef.current = true;
            setItems((current) => current.filter((item) => item.addonInstanceId !== instanceId));
            setConfirmId(null);
            setWithdrawn(true);
        } catch {
            setError(t('billing.addonPurchase.recurringAddons.withdrawError'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className={styles.root}>
            {loading && <p role="status">{t('billing.addonPurchase.recurringAddons.loading')}</p>}
            {error && <p role="alert">{error}</p>}
            {withdrawn && (
                <p
                    ref={statusRef}
                    role="status"
                    tabIndex={-1}
                    data-testid="recurring-addon-withdrawn"
                >
                    {t('billing.addonPurchase.recurringAddons.withdrawn')}
                </p>
            )}
            {!loading && !error && awaiting && (
                <p
                    role="status"
                    data-testid="recurring-addons-processing"
                >
                    {t('billing.addonPurchase.recurringAddons.processing')}
                </p>
            )}
            {!loading && !error && slow && !awaiting && (
                <p
                    role="status"
                    data-testid="recurring-addons-processing-slow"
                >
                    {t('billing.addonPurchase.recurringAddons.processingSlow')}
                </p>
            )}
            {!loading && !error && !awaiting && !slow && items.length === 0 && (
                <EmptyState
                    icon={
                        <PackageIcon
                            size={28}
                            aria-hidden={true}
                        />
                    }
                    title={t('billing.addonPurchase.recurringAddons.empty')}
                    description={
                        purchaseBelow
                            ? t('billing.addonPurchase.recurringAddons.emptyPurchaseBelow')
                            : needsActiveSubscription
                              ? t(
                                    'billing.addonPurchase.recurringAddons.emptyNeedsActiveSubscription'
                                )
                              : undefined
                    }
                    action={
                        purchaseBelow ? undefined : (
                            <LinkButton href={buildUrl({ locale, path: 'mi-cuenta/suscripcion' })}>
                                {t(
                                    needsActiveSubscription
                                        ? 'billing.addonPurchase.recurringAddons.viewSubscription'
                                        : 'billing.addonPurchase.recurringAddons.viewSubscriptions'
                                )}
                            </LinkButton>
                        )
                    }
                />
            )}
            {items.length > 0 && (
                <DataList label={t('billing.addonPurchase.recurringAddons.title')}>
                    {items.map((item) => (
                        <ListRow
                            key={item.addonInstanceId}
                            rowId={item.addonInstanceId}
                            title={
                                <span data-testid={`recurring-addon-${item.addonInstanceId}`}>
                                    {getAddonName({
                                        offer: {
                                            slug: item.slug,
                                            name: item.name,
                                            description: null
                                        },
                                        t
                                    })}
                                </span>
                            }
                            meta={
                                <span>
                                    {formatPrice({
                                        amount: item.price / 100,
                                        currency: item.currency,
                                        locale
                                    })}{' '}
                                    · {t(`billing.addonPurchase.cycle.${item.cycle}`)}
                                </span>
                            }
                            description={
                                <span>
                                    {item.targetName ??
                                        t('billing.addonPurchase.recurringAddons.noListing')}
                                </span>
                            }
                            // The confirmation text lives in the title column: inside the
                            // `auto`-width actions column it widened that column until the
                            // title collapsed to one letter per line (HOS-2668).
                            extra={
                                confirmId === item.addonInstanceId ? (
                                    <p
                                        className={styles.confirmText}
                                        data-testid="recurring-addon-withdraw-confirm-text"
                                    >
                                        {t('billing.addonPurchase.recurringAddons.confirmText')}
                                    </p>
                                ) : undefined
                            }
                            actions={[
                                confirmId === item.addonInstanceId ? (
                                    <div
                                        key="confirm"
                                        className={styles.confirm}
                                        data-testid="recurring-addon-withdraw-confirm"
                                    >
                                        <Button
                                            variant="secondary"
                                            className={styles.withdrawButton}
                                            ref={confirmButtonRef}
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                                void confirmWithdrawal({
                                                    instanceId: item.addonInstanceId
                                                })
                                            }
                                        >
                                            {t('billing.addonPurchase.recurringAddons.confirm')}
                                        </Button>
                                        <Button
                                            variant="secondary"
                                            type="button"
                                            disabled={busy}
                                            onClick={() => {
                                                restoreTriggerFocusRef.current = true;
                                                setConfirmId(null);
                                            }}
                                        >
                                            {t('billing.addonPurchase.recurringAddons.cancel')}
                                        </Button>
                                    </div>
                                ) : (
                                    <Button
                                        key="withdraw"
                                        variant="secondary"
                                        className={styles.withdrawButton}
                                        ref={
                                            item.addonInstanceId === focusReturnIdRef.current
                                                ? triggerRef
                                                : undefined
                                        }
                                        type="button"
                                        data-testid={`recurring-addon-withdraw-${item.addonInstanceId}`}
                                        onClick={() => {
                                            focusReturnIdRef.current = item.addonInstanceId;
                                            setConfirmId(item.addonInstanceId);
                                        }}
                                    >
                                        {t('billing.addonPurchase.recurringAddons.withdraw')}
                                    </Button>
                                )
                            ]}
                        />
                    ))}
                </DataList>
            )}
        </div>
    );
}
