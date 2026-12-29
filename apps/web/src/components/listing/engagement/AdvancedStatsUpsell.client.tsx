/**
 * @file AdvancedStatsUpsell.client.tsx
 * @description The shared plan lock (`LockedState`) with the two ways out of a locked advanced-statistics panel (HOS-2938, owner
 * decision 2026-12-09): the add-on that grants `view_advanced_stats` in the vertical, and the
 * plan that includes it.
 *
 * Both come from the catalog, never from a map in code: the add-on is the saleable offer of
 * `GET /protected/billing/addons/offers` that is compatible with the vertical and grants the
 * key (name and price are the catalog's), and the plan name is resolved by the page from the
 * public plan catalog. Without a catalog add-on only the plan link shows; without a plan name
 * the plan link falls back to "Ver planes".
 *
 * Rendered only inside a locked notice, which an owner whose plan already includes advanced
 * statistics never reaches: that is why a Premium owner never sees the add-on here.
 * «Ver planes» is the primary action; the add-on, when sold, is the secondary one.
 */

import { type JSX, useEffect, useState } from 'react';
import { LockedState } from '@/components/account/ui/LockedState';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import { type CapAddonOffer, capAddonHref } from '@/lib/billing/addon-cap-offer';
import { getAddonName } from '@/lib/billing/addon-purchase';
import { findEntitlementAddonOffer } from '@/lib/billing/entitlement-addon-offer';
import { formatPrice } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/** The entitlement both ways out unlock. */
export const ADVANCED_STATS_ENTITLEMENT_KEY = 'view_advanced_stats';

/** Props of {@link AdvancedStatsUpsell}. */
export interface AdvancedStatsUpsellProps {
    readonly locale: SupportedLocale;
    /** Vertical the statistics belong to; the add-on must be compatible with it. */
    readonly vertical: 'accommodation' | 'venue' | 'experience';
    /** Pricing page of the vertical, relative (`planes/...`). */
    readonly pricingPath: string;
    /** First plan of the vertical, in catalog order, that includes advanced statistics. */
    readonly unlockingPlanName: string | null;
    /** What the locked feature is, in a few words. */
    readonly feature: string;
    /** One sentence on what it does for the owner. */
    readonly description: string;
    /** Offers reader; defaults to `billingAddonApi.offers`. Injected by tests. */
    readonly fetchOffers?: () => ReturnType<typeof billingAddonApi.offers>;
}

/**
 * Renders the locked card with «Ver planes» and, when the catalog sells one for the vertical,
 * the add-on link. A failed catalog read never hides «Ver planes».
 */
export function AdvancedStatsUpsell({
    locale,
    vertical,
    pricingPath,
    unlockingPlanName,
    feature,
    description,
    fetchOffers
}: AdvancedStatsUpsellProps): JSX.Element {
    const { t } = createTranslations(locale);
    const [addon, setAddon] = useState<CapAddonOffer | null>(null);

    useEffect(() => {
        let cancelled = false;
        const read = fetchOffers ?? (() => billingAddonApi.offers());
        void (async () => {
            try {
                const result = await read();
                if (cancelled || !result.ok) return;
                setAddon(
                    findEntitlementAddonOffer({
                        offers: result.data.items,
                        vertical,
                        entitlementKey: ADVANCED_STATS_ENTITLEMENT_KEY
                    })
                );
            } catch {
                // The plan link stays as the only way out.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [fetchOffers, vertical]);

    return (
        <div data-testid="advanced-stats-upsell">
            <LockedState
                locale={locale}
                reason={{
                    kind: 'plan',
                    feature,
                    description,
                    plans: unlockingPlanName ? [{ name: unlockingPlanName }] : [],
                    plansHref: buildUrl({ locale, path: pricingPath }),
                    ...(addon
                        ? {
                              secondaryAction: {
                                  href: capAddonHref({ locale, vertical, slug: addon.slug }),
                                  label: t(
                                      'listing.owner.engagement.upsellAddon',
                                      'Sumar {{name}} por {{price}} al mes',
                                      {
                                          name: getAddonName({
                                              offer: { ...addon, description: null },
                                              t
                                          }),
                                          price: formatPrice({
                                              amount: addon.price / 100,
                                              currency: addon.currency,
                                              locale
                                          })
                                      }
                                  )
                              }
                          }
                        : {})
                }}
            />
        </div>
    );
}
