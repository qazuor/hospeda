/**
 * @file AdvancedStatsUpsell.client.tsx
 * @description The two ways out of a locked advanced-statistics panel (HOS-2938, owner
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
 */

import { type JSX, useEffect, useState } from 'react';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import { type CapAddonOffer, capAddonHref } from '@/lib/billing/addon-cap-offer';
import { getAddonName } from '@/lib/billing/addon-purchase';
import { findEntitlementAddonOffer } from '@/lib/billing/entitlement-addon-offer';
import { formatPrice } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './AdvancedStatsUpsell.module.css';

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
    /** Offers reader; defaults to `billingAddonApi.offers`. Injected by tests. */
    readonly fetchOffers?: () => ReturnType<typeof billingAddonApi.offers>;
}

/**
 * Renders the add-on link (when the catalog sells one for the vertical) and the plan link.
 * A failed catalog read never hides the plan link.
 */
export function AdvancedStatsUpsell({
    locale,
    vertical,
    pricingPath,
    unlockingPlanName,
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
        <ul
            className={styles.actions}
            data-testid="advanced-stats-upsell"
        >
            {addon && (
                <li>
                    <a
                        href={capAddonHref({ locale, vertical, slug: addon.slug })}
                        data-testid="advanced-stats-upsell-addon"
                    >
                        {t(
                            'listing.owner.engagement.upsellAddon',
                            'Sumar {{name}} por {{price}} al mes',
                            {
                                name: getAddonName({ offer: { ...addon, description: null }, t }),
                                price: formatPrice({
                                    amount: addon.price / 100,
                                    currency: addon.currency,
                                    locale
                                })
                            }
                        )}
                    </a>
                </li>
            )}
            <li>
                <a
                    href={buildUrl({ locale, path: pricingPath })}
                    data-testid="advanced-stats-upsell-plan"
                >
                    {unlockingPlanName
                        ? t('listing.owner.engagement.upsellPlan', 'Pasarte a {{plan}}', {
                              plan: unlockingPlanName
                          })
                        : t('listing.owner.engagement.seePlans', 'Ver planes')}
                </a>
            </li>
        </ul>
    );
}
