/**
 * Tourist plan line for the account menus. Loaded on demand (dynamic import)
 * so the early-hydrating menu islands do not pull the protected API client.
 */
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { readTouristCatalog } from '@/lib/billing/gate-plan-names';
import { resolvePaidBenefit, touristBadgeCatalog } from '@/lib/billing/plan-badge';
import { resolveTouristVipBenefitKeys } from '@/lib/billing/tourist-vip-benefits';

/** A paid business plan the account holds, next to its tourist plan. */
export interface MenuBusinessPlan {
    readonly vertical: 'accommodation' | 'venue' | 'experience' | 'partner';
    readonly name: string;
}

export interface MenuPlan {
    readonly name: string;
    readonly paid: boolean;
    readonly until: string | null;
    readonly upgrade: string | null;
    /** Business plans in force (paid or granted); the menu names these first. */
    readonly businessPlans?: readonly MenuBusinessPlan[];
    /** Whether the tourist plan comes included with a business plan instead of being paid. */
    readonly included?: boolean;
}

type OwnSubscriptionsRead = Awaited<ReturnType<typeof billingSubscriptionApi.listMine>>;

const BUSINESS_VERTICALS: readonly string[] = ['accommodation', 'venue', 'experience', 'partner'];
const isBusinessVertical = (vertical: string): vertical is MenuBusinessPlan['vertical'] =>
    BUSINESS_VERTICALS.includes(vertical);

/** The business plans that give service today: a customer pause or a suspension gives none. */
function businessPlansOf(mine: OwnSubscriptionsRead | null): readonly MenuBusinessPlan[] {
    if (!mine?.ok) return [];
    const inForce = mine.data.subscriptions.filter(
        (row) =>
            ['ACTIVE', 'CANCEL_SCHEDULED', 'GRACE_PERIOD'].includes(row.status) ||
            (row.status === 'PAUSED' && row.pause?.reason === 'COURTESY')
    );
    return [...inForce, ...(mine.data.permanentGrants ?? [])].flatMap(({ vertical, plan }) =>
        isBusinessVertical(vertical) ? [{ vertical, name: plan.name }] : []
    );
}

/** Read the signed-in account's plans for the navigation menu: tourist line and business plans. */
export async function readMenuPlan(): Promise<MenuPlan | null> {
    const [result, situation, mine] = await Promise.all([
        readTouristCatalog(),
        billingSubscriptionApi.pricingSituation({ vertical: 'tourist', cookieHeader: undefined }),
        billingSubscriptionApi.listMine({}).catch(() => null)
    ]);
    const plan = resolveTouristPlan({ result, situation, mine });
    if (!plan) return null;
    const businessPlans = businessPlansOf(mine);
    return businessPlans.length > 0 ? { ...plan, businessPlans } : plan;
}

/** The tourist plan line alone, from the reads {@link readMenuPlan} already made. */
function resolveTouristPlan({
    result,
    situation,
    mine
}: {
    readonly result: Awaited<ReturnType<typeof readTouristCatalog>>;
    readonly situation: Awaited<ReturnType<typeof billingSubscriptionApi.pricingSituation>>;
    readonly mine: OwnSubscriptionsRead | null;
}): MenuPlan | null {
    if (!situation.ok) return null;
    const { floor, plans } = touristBadgeCatalog({ result });
    if (!floor) return null;
    const state = situation.data;
    if (state.situation === 'TOURIST_VIP_INHERITED') {
        const name = resolveTouristVipBenefitKeys({ result })?.badgeName;
        return name ? { name, paid: true, until: null, upgrade: null, included: true } : null;
    }
    if (state.situation === 'GRANTED') {
        // HOS-2665: a granted plan is paid-for content with nothing billed, so no date.
        const plan = plans.find((entry) => entry.id === state.planId);
        return { name: plan?.name ?? state.planName, paid: true, until: null, upgrade: null };
    }
    if (state.situation === 'SUBSCRIBED') {
        if (!['ACTIVE', 'CANCEL_SCHEDULED', 'GRACE_PERIOD'].includes(state.status)) return null;
        if (!mine?.ok) return null;
        const row = mine.data.subscriptions.find(
            (sub) => sub.vertical === 'tourist' && sub.status === state.status
        );
        const plan = plans.find((entry) => entry.slug === row?.plan.slug);
        if (!plan || !row) return null;
        return {
            name: plan.name,
            paid: true,
            until: row.nextCharge?.at ?? row.serviceEndsAt ?? null,
            upgrade: null
        };
    }
    // HOS-3443: a live agreement has no menu line yet; the agreed plan name arrives in A5.10.
    if (state.situation === 'AGREEMENT') return null;
    if (state.situation !== 'CHECKOUT' && state.situation !== 'NO_PLANS') return null;
    const upgrade =
        state.situation === 'CHECKOUT'
            ? (plans.find((plan) =>
                  plan.entitlements.some(
                      (entitlement) =>
                          resolvePaidBenefit({ floor, plans: [plan], entitlement }) !== null
                  )
              )?.name ?? null)
            : null;
    return { name: floor.name, paid: false, until: null, upgrade };
}
