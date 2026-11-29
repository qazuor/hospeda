/**
 * @file use-ai-quota-view.ts
 * @description Turns a {@link UseAiUsageResult} into what `AiQuotaCounter`
 * renders: the balance of one quota, its renewal instant and, when it is worth
 * offering, the catalog plan to upsell (HOS-2674). Shared by the listing chat and
 * the AI search panel.
 *
 * The tourist catalog is read lazily: only once the viewer is near or at the
 * limit, the only states that show an upsell.
 *
 * @module hooks/use-ai-quota-view
 */

import { AnalyticsEvents } from '@repo/analytics';
import type { AiQuotaBalance } from '@repo/schemas';
import { resolveAiQuotaThreshold } from '@repo/utils';
import { useEffect, useState } from 'react';
import type {
    AiQuotaCounterKind,
    AiQuotaCounterUpsell
} from '@/components/accommodation/AiQuotaCounter';
import { resolveAiQuotaUpsellPlan } from '@/lib/ai-quota-upsell-plan';
import { trackEvent } from '@/lib/analytics/umami-client';
import { fetchPublicPlans } from '@/lib/billing/fetch-plans';
import { touristBadgeCatalog } from '@/lib/billing/plan-badge';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import type { UseAiUsageResult } from './use-ai-usage';

/** What the counter needs to render one quota. */
export interface AiQuotaView {
    readonly balance: AiQuotaBalance;
    readonly resetsAt: string;
    readonly upsell?: AiQuotaCounterUpsell;
}

/** Input of {@link useAiQuotaView}. */
export interface UseAiQuotaViewInput {
    readonly usage: UseAiUsageResult;
    readonly kind: AiQuotaCounterKind;
    readonly locale: SupportedLocale;
    /** Base URL of the API, for the public plan catalog read. */
    readonly apiUrl: string;
    /** Called when the upsell CTA is clicked. */
    readonly onUpsellClick?: () => void;
}

/** Where the tourist plans are compared. `ref` attributes the click to this surface. */
function upsellHref({
    locale,
    kind
}: {
    readonly locale: SupportedLocale;
    readonly kind: AiQuotaCounterKind;
}): string {
    return `${buildUrl({ locale, path: 'planes/turistas/precios/' })}?ref=ai_quota_counter_${kind}`;
}

/**
 * Resolves the balance and the upsell of one tourist quota.
 *
 * @param input - {@link UseAiQuotaViewInput}
 * @returns The view, or `undefined` while loading, after a failure (the chat or
 * search stays usable and shows nothing) and when the viewer has no usage.
 */
export function useAiQuotaView({
    usage,
    kind,
    locale,
    apiUrl,
    onUpsellClick
}: UseAiQuotaViewInput): AiQuotaView | undefined {
    const tourist = usage.data?.tourist;
    const balance = usage.status === 'error' ? undefined : tourist?.[kind];
    const resetsAt = usage.data?.period.resetsAt;
    const limit = balance?.kind === 'metered' ? balance.limit : undefined;
    const used = balance?.used ?? 0;
    const needsUpsell =
        limit !== undefined && resolveAiQuotaThreshold({ used, limit }).threshold !== null;
    // A limit of 0 has no threshold but is exhausted, so it offers the upsell too.
    const offersUpsell = needsUpsell || (limit !== undefined && limit === 0);

    const [upsellName, setUpsellName] = useState<string>();
    useEffect(() => {
        if (!offersUpsell || limit === undefined) {
            setUpsellName(undefined);
            return;
        }
        let active = true;
        async function load(currentLimit: number): Promise<void> {
            try {
                const result = await fetchPublicPlans({ vertical: 'tourist', apiUrl });
                if (!active) return;
                const { plans } = touristBadgeCatalog({ result });
                setUpsellName(resolveAiQuotaUpsellPlan({ plans, kind, currentLimit }).plan?.name);
            } catch {
                if (active) setUpsellName(undefined);
            }
        }
        void load(limit);
        return () => {
            active = false;
        };
    }, [offersUpsell, limit, kind, apiUrl]);

    if (!balance || !resetsAt) return undefined;
    return {
        balance,
        resetsAt,
        upsell: upsellName
            ? {
                  name: upsellName,
                  href: upsellHref({ locale, kind }),
                  onClick: () => {
                      trackEvent(AnalyticsEvents.aiQuotaCounterUpsellClicked, { kind, locale });
                      onUpsellClick?.();
                  }
              }
            : undefined
    };
}
