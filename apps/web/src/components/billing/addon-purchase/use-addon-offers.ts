import type { AddonOffersResponse } from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import { visibleApiMessage } from '@/lib/api-errors';
import { offersForAccountVerticals } from '@/lib/billing/addon-account-verticals';
import {
    type ActiveAddonInstance,
    isAddonActiveOnTarget,
    purchasableOffers
} from '@/lib/billing/addon-purchase';
import type { createTranslations } from '@/lib/i18n';
import { findFullyIncludedOffers } from './load-addon-targets';
import type { AddonPurchaseView } from './use-addon-purchase-back';

type Offer = AddonOffersResponse['items'][number];

/** Load saleable offers and narrow every target to the account's subscription verticals. */
export function useAddonOffers(input: {
    readonly accountVerticals: readonly string[] | null;
    /** HOS-3221: an add-on held on a destination is never hidden. */
    readonly activeInstances: readonly ActiveAddonInstance[];
    readonly returnOrderRequestId: string | null;
    readonly t: ReturnType<typeof createTranslations>['t'];
    readonly setView: (view: AddonPurchaseView) => void;
    readonly setError: (error: string | null) => void;
}): {
    readonly offers: readonly Offer[];
    /** Each offered product's verticals in the catalog, before narrowing (HOS-2988 badge). */
    readonly catalogVerticals: Readonly<Record<string, readonly string[]>>;
} {
    const { accountVerticals, activeInstances, returnOrderRequestId, t, setView, setError } = input;
    const [offers, setOffers] = useState<readonly Offer[]>([]);
    const [fullyIncluded, setFullyIncluded] = useState<Readonly<Record<string, readonly string[]>>>(
        {}
    );
    const [catalogVerticals, setCatalogVerticals] = useState<
        Readonly<Record<string, readonly string[]>>
    >({});

    useEffect(() => {
        let alive = true;
        void billingAddonApi
            .offers()
            .then(async (result) => {
                if (!alive) return;
                if (result.ok) {
                    const offered = offersForAccountVerticals({
                        offers: purchasableOffers(result.data.items),
                        accountVerticals
                    });
                    const narrowed = offered.map((item) => ({
                        ...item,
                        compatibleVerticals: item.compatibleVerticals.filter(
                            (vertical) => !accountVerticals || accountVerticals.includes(vertical)
                        )
                    }));
                    const included = await findFullyIncludedOffers({
                        offers: narrowed,
                        fallbackMessage: t('billing.addonPurchase.loadError')
                    });
                    if (!alive) return;
                    setFullyIncluded(included);
                    setCatalogVerticals(
                        Object.fromEntries(
                            offered.map((item) => [item.productId, item.compatibleVerticals])
                        )
                    );
                    setOffers(narrowed);
                    if (!returnOrderRequestId) setView('OFFERS');
                } else
                    setError(
                        visibleApiMessage({ error: result.error }) ??
                            t('billing.addonPurchase.loadError')
                    );
            })
            .catch((cause: unknown) => {
                if (alive)
                    setError(
                        cause instanceof Error
                            ? cause.message
                            : t('billing.addonPurchase.loadError')
                    );
            });
        return () => {
            alive = false;
        };
    }, [returnOrderRequestId, t, accountVerticals, setView, setError]);

    return useMemo(
        () => ({
            offers: offers.filter(
                (offer) =>
                    !fullyIncluded[offer.productId] ||
                    fullyIncluded[offer.productId]?.some((targetId) =>
                        isAddonActiveOnTarget({
                            active: activeInstances,
                            slug: offer.slug,
                            targetId
                        })
                    )
            ),
            catalogVerticals
        }),
        [offers, fullyIncluded, activeInstances, catalogVerticals]
    );
}
