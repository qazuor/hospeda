import { PackageIcon } from '@repo/icons';
import {
    AddonWithdrawalResponseSchema,
    type OwnerRedundantAddon,
    OwnerRedundantAddonsResponseSchema
} from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import { translateApiError } from '@/lib/api-errors';
import { getAddonName } from '@/lib/billing/addon-purchase';
import { announceAddonWithdrawn } from '@/lib/billing/addon-withdrawn';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './RedundantAddonsNotice.module.css';

const REASON_KEY = {
    PLAN_COVERS: 'billing.addonPurchase.redundantAddons.reasonPlanCovers',
    RUBRO_UNUSED: 'billing.addonPurchase.redundantAddons.reasonRubroUnused'
} as const;

/**
 * Warns the owner about live add-on packs that stopped helping them after a plan upgrade or a
 * rubro change (HOS-3205), each with its reason and a button that cancels it through the same
 * withdrawal route as the active add-ons list. Renders nothing when every pack still helps.
 * Nothing is cancelled unless the owner confirms.
 */
export function RedundantAddonsNotice({ locale }: { readonly locale: SupportedLocale }) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const [items, setItems] = useState<readonly OwnerRedundantAddon[]>([]);
    const [confirmId, setConfirmId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        void billingAddonApi
            .listRedundantAddons()
            .then((result) => {
                if (!active || !result.ok) return;
                const parsed = OwnerRedundantAddonsResponseSchema.safeParse(result.data);
                if (parsed.success) setItems(parsed.data.items);
            })
            // A warning that cannot load is simply absent: the active list below stays the source of truth.
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, []);

    async function confirmWithdrawal({ instanceId }: { readonly instanceId: string }) {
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
            setItems((current) => current.filter((item) => item.addonInstanceId !== instanceId));
            setConfirmId(null);
            announceAddonWithdrawn();
        } catch {
            setError(t('billing.addonPurchase.recurringAddons.withdrawError'));
        } finally {
            setBusy(false);
        }
    }

    if (items.length === 0 && !error) return null;

    return (
        <section
            className={styles.root}
            aria-labelledby="redundant-addons-title"
            data-testid="redundant-addons"
        >
            <h3
                id="redundant-addons-title"
                className={styles.title}
            >
                <PackageIcon
                    size={18}
                    aria-hidden={true}
                />{' '}
                {t('billing.addonPurchase.redundantAddons.title')}
            </h3>
            <p className={styles.intro}>{t('billing.addonPurchase.redundantAddons.intro')}</p>
            {error && <p role="alert">{error}</p>}
            <ul className={styles.list}>
                {items.map((item) => (
                    <li
                        key={item.addonInstanceId}
                        className={styles.item}
                        data-testid={`redundant-addon-${item.addonInstanceId}`}
                    >
                        <div className={styles.body}>
                            <strong>
                                {getAddonName({
                                    offer: { slug: item.slug, name: item.name, description: null },
                                    t
                                })}
                            </strong>
                            {item.targetName && (
                                <span>
                                    {t(
                                        'billing.addonPurchase.redundantAddons.onListing',
                                        undefined,
                                        {
                                            listing: item.targetName
                                        }
                                    )}
                                </span>
                            )}
                            <span data-testid={`redundant-addon-reason-${item.addonInstanceId}`}>
                                {t(REASON_KEY[item.reason])}
                            </span>
                            {confirmId === item.addonInstanceId && (
                                <span data-testid="redundant-addon-confirm-text">
                                    {t('billing.addonPurchase.recurringAddons.confirmText')}
                                </span>
                            )}
                        </div>
                        <div className={styles.actions}>
                            {confirmId === item.addonInstanceId ? (
                                <>
                                    <Button
                                        variant="secondary"
                                        type="button"
                                        disabled={busy}
                                        onClick={() => setConfirmId(null)}
                                    >
                                        {t('billing.addonPurchase.recurringAddons.cancel')}
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        className={styles.withdrawButton}
                                        type="button"
                                        disabled={busy}
                                        onClick={(event) => {
                                            if (event.detail > 1) return;
                                            void confirmWithdrawal({
                                                instanceId: item.addonInstanceId
                                            });
                                        }}
                                    >
                                        {t('billing.addonPurchase.recurringAddons.confirm')}
                                    </Button>
                                </>
                            ) : (
                                <Button
                                    variant="secondary"
                                    className={styles.withdrawButton}
                                    type="button"
                                    data-testid={`redundant-addon-withdraw-${item.addonInstanceId}`}
                                    onClick={() => setConfirmId(item.addonInstanceId)}
                                >
                                    {t('billing.addonPurchase.recurringAddons.withdraw')}
                                </Button>
                            )}
                        </div>
                    </li>
                ))}
            </ul>
        </section>
    );
}
