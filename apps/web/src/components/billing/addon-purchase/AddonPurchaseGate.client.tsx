import { PackageIcon } from '@repo/icons';
import { useEffect, useMemo, useState } from 'react';
import { EmptyState } from '@/components/account/ui/EmptyState';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { Skeleton } from '@/components/account/ui/Skeleton';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { accountVerticalsFrom } from '@/lib/billing/addon-account-verticals';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { AddonPurchase } from './AddonPurchase.client';

/** Props of {@link AddonPurchaseGate}. */
export interface AddonPurchaseGateProps {
    readonly locale: SupportedLocale;
    /** The Mercado Pago return id, when the owner comes back to settle a purchase. */
    readonly returnOrderRequestId: string | null;
    readonly accountEmail: string;
    /** Where «Ver planes» goes (`resolveEmptySubscriptionPlansPath`, owner decision 2). */
    readonly plansPath: string;
    /** Verticals with a running free trial (HOS-3206): they open the store without a plan. */
    readonly trialVerticals?: readonly string[];
}

/** Stable default, so the subscriptions read does not rerun on every render. */
const NO_TRIALS: readonly string[] = [];

/** What the gate knows about the account's subscriptions. */
type GateState = 'LOADING' | 'NONE' | 'SOME';

/**
 * The add-ons page's entry (owner decision 3, Mi cuenta UI epic): an account
 * with NO subscription at all sees «Antes tenés que suscribirte a un plan» and
 * the plans CTA instead of the purchase flow, because an add-on only exists on
 * top of a plan. The read happens in the browser, like every billing read of
 * this page (AC:B10:11), so the page stays session-blind.
 *
 * Only a SUCCESSFUL read listing zero subscriptions, with no running trial (HOS-3206), closes
 * the flow. A failed
 * read opens it (the flow handles its own states and the server stays the
 * authority), and a return from Mercado Pago skips the read entirely: there is
 * an order to settle.
 *
 * HOS-2988: one gate for the whole store (the per-vertical sections are gone); the add-ons
 * page filters by vertical inside the store.
 *
 * HOS-2599: the same read tells which verticals the account works in, so the
 * flow offers only the add-ons the catalog marks compatible with them. When the
 * verticals are unknown (failed read, return from Mercado Pago) every add-on
 * stays on offer and the server decides.
 *
 * @param props - See {@link AddonPurchaseGateProps}.
 * @returns The empty state, a loading skeleton, or the purchase flow.
 */
export function AddonPurchaseGate({
    locale,
    returnOrderRequestId,
    accountEmail,
    plansPath,
    trialVerticals = NO_TRIALS
}: AddonPurchaseGateProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const [state, setState] = useState<GateState>(returnOrderRequestId ? 'SOME' : 'LOADING');
    const [accountVerticals, setAccountVerticals] = useState<readonly string[] | null>(null);

    useEffect(() => {
        if (returnOrderRequestId) return;
        let alive = true;
        const read = async () => {
            try {
                const result = await billingSubscriptionApi.listMine({});
                if (!alive) return;
                if (result.ok)
                    setAccountVerticals([
                        ...new Set([
                            ...accountVerticalsFrom({ subscriptions: result.data.subscriptions }),
                            ...trialVerticals
                        ])
                    ]);
                const nothing =
                    result.ok &&
                    result.data.subscriptions.length === 0 &&
                    trialVerticals.length === 0;
                setState(nothing ? 'NONE' : 'SOME');
            } catch {
                if (alive) setState('SOME');
            }
        };
        void read();
        return () => {
            alive = false;
        };
    }, [returnOrderRequestId, trialVerticals]);

    if (state === 'LOADING') {
        return (
            <Skeleton
                locale={locale}
                shape="block"
            />
        );
    }
    if (state === 'NONE') {
        return (
            <div data-testid="addons-no-subscription">
                <EmptyState
                    icon={
                        <PackageIcon
                            size={28}
                            aria-hidden={true}
                        />
                    }
                    title={t('billing.addonPurchase.noSubscription.title')}
                    description={t('billing.addonPurchase.noSubscription.description')}
                    action={
                        <LinkButton
                            href={buildUrl({ locale, path: plansPath })}
                            data-testid="addons-no-subscription-plans"
                        >
                            {t('billing.addonPurchase.noSubscription.viewPlans')}
                        </LinkButton>
                    }
                />
            </div>
        );
    }
    return (
        <AddonPurchase
            locale={locale}
            returnOrderRequestId={returnOrderRequestId}
            accountEmail={accountEmail}
            accountVerticals={accountVerticals}
        />
    );
}
