import { LimitKeyEnum } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { fetchPublicPlans } from '@/lib/billing/fetch-plans';
import { touristBadgeCatalog } from '@/lib/billing/plan-badge';
import { resolveTouristVipBenefitKeys } from '@/lib/billing/tourist-vip-benefits';

interface ChatPlan {
    readonly viewer: string | null;
    readonly quota: number | undefined;
    readonly name?: string;
    /** True when the viewer holds a Tourist VIP title (own plan or inherited). */
    readonly vip?: boolean;
}

/** Read the tourist plan on open; a catalog allowance is not a remaining balance. */
export function useListingChatPlan({
    apiUrl,
    enabled,
    viewer
}: {
    readonly apiUrl: string;
    readonly enabled: boolean;
    readonly viewer: string | null;
}): ChatPlan | undefined {
    const [plan, setPlan] = useState<ChatPlan>();
    useEffect(() => {
        if (!enabled) return;
        let active = true;
        async function load() {
            const [result, api] = await Promise.all([
                fetchPublicPlans({ vertical: 'tourist', apiUrl }),
                viewer ? import('@/lib/api/endpoints-protected') : undefined
            ]);
            const { floor, plans } = touristBadgeCatalog({ result });
            const key = LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH;
            let name: string | undefined;
            let quota: number | undefined;
            let vip = false;
            if (api) {
                const situation = await api.billingSubscriptionApi.pricingSituation({
                    vertical: 'tourist'
                });
                const state = situation.ok ? situation.data : undefined;
                if (state?.situation === 'TOURIST_VIP_INHERITED') {
                    vip = true;
                    const inherited = resolveTouristVipBenefitKeys({ result })?.plan;
                    name = plans.find((candidate) => candidate.slug === inherited?.slug)?.name;
                    quota = inherited?.limits[key];
                } else if (state?.situation === 'GRANTED') {
                    // HOS-2665: a plan held through a permanent grant is a VIP title too.
                    vip = true;
                    name =
                        plans.find((candidate) => candidate.id === state.planId)?.name ??
                        state.planName;
                    // The grant decides the allowance, so read the effective set.
                    const effective = await api.effectiveSetApi.get({ vertical: 'tourist' });
                    quota = effective.ok ? effective.data.limits[key] : undefined;
                } else if (
                    state?.situation === 'AGREEMENT' &&
                    state.agreementState === 'INCLUDED'
                ) {
                    // HOS-3460: an agreed plan is a VIP title too, unless it is suspended.
                    const { readAgreementTitles } = await import('@/lib/billing/agreement-titles');
                    const held = (await readAgreementTitles())?.find(
                        (title) => title.vertical === 'tourist'
                    );
                    vip = held?.status !== 'SUSPENDED';
                    name = held?.planName;
                    const effective = await api.effectiveSetApi.get({ vertical: 'tourist' });
                    quota = effective.ok ? effective.data.limits[key] : undefined;
                } else if (
                    state?.situation === 'SUBSCRIBED' &&
                    ['ACTIVE', 'GRACE_PERIOD', 'CANCEL_SCHEDULED'].includes(state.status)
                ) {
                    vip = true;
                    const mine = await api.billingSubscriptionApi.listMine({});
                    const row = mine.ok
                        ? mine.data.subscriptions.find(
                              (sub) => sub.vertical === 'tourist' && sub.status === state.status
                          )
                        : undefined;
                    const paid = plans.find((candidate) => candidate.slug === row?.plan.slug);
                    name = paid?.name;
                    quota = paid?.limits[key];
                } else {
                    // A grant can change the effective allowance without a commercial plan.
                    const effective = await api.effectiveSetApi.get({ vertical: 'tourist' });
                    quota = effective.ok ? effective.data.limits[key] : undefined;
                }
            } else {
                quota = floor?.limits[key];
            }
            if (active)
                setPlan({
                    viewer,
                    name,
                    vip,
                    quota: quota && Number.isFinite(quota) && quota > 0 ? quota : undefined
                });
        }
        void load().catch(() => {
            if (active) setPlan(undefined);
        });
        return () => {
            active = false;
        };
    }, [apiUrl, enabled, viewer]);
    return plan?.viewer === viewer ? plan : undefined;
}
