/** Pure per-card presentation of the backend-resolved pricing situation. */
import {
    type ListingNoticesResponse,
    type PricingSituationResponse,
    type PricingSituationVertical,
    PublicationStatusEnum
} from '@repo/schemas';
import { billingSubscriptionApi, publishApi } from '@/lib/api/endpoints-protected';
import type { ApiResult } from '@/lib/api/types';
import type { PricingAudience } from '@/lib/billing-i18n';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { buildSignupCheckoutHref } from './signup-checkout';
import { readUnitUsage, type UnitUsage } from './unit-usage';

/** Backend situation vertical associated with each pricing audience. */
export const PRICING_VERTICAL_BY_AUDIENCE: Record<
    PricingAudience,
    PricingSituationVertical | null
> = {
    owner: 'accommodation',
    tourist: 'tourist',
    venue: 'venue',
    experience: 'experience',
    partner: null
};

/**
 * Where the host manages the listings of one vertical (HOS-1977, HOS-1998).
 * `null`: the vertical owns no listings (tourist), so there is nothing to
 * republish.
 */
const LISTINGS_PATH_BY_PRICING_VERTICAL: Record<PricingSituationVertical, string | null> = {
    accommodation: 'mi-cuenta/propiedades',
    venue: 'mi-cuenta/comercio',
    experience: 'mi-cuenta/comercio',
    tourist: null
};

/** The publish-API vertical slug of each pricing vertical, `null` for tourist. */
const PUBLISH_SLUG_BY_PRICING_VERTICAL: Record<
    PricingSituationVertical,
    'accommodation' | 'venue' | 'experience' | null
> = {
    accommodation: 'accommodation',
    venue: 'venue',
    experience: 'experience',
    tourist: null
};

type LiveStatus = Extract<PricingSituationResponse, { situation: 'SUBSCRIBED' }>['status'];
/** Statuses that permit an active subscriber to request another option. */
export const PRICING_PLAN_CHANGE_OFFER: Record<LiveStatus, boolean> = {
    ACTIVE: true,
    GRACE_PERIOD: false,
    SUSPENDED: false,
    CANCEL_SCHEDULED: false,
    PAUSED: false,
    PENDING_AUTHORIZATION: false
};

/** Renderable action state for one card. */
export type PlanCardCtaView =
    | {
          readonly kind: 'checkout';
          readonly links: readonly {
              readonly cycle: 'monthly' | 'annual';
              readonly href: string;
              readonly resumes: boolean;
          }[];
      }
    | { readonly kind: 'current'; readonly changeOptions: readonly string[] }
    | { readonly kind: 'republish'; readonly href: string }
    | { readonly kind: 'planChange'; readonly optionIds: readonly string[] }
    | { readonly kind: 'vipInherited' }
    /** HOS-2665: the card's plan is held through a permanent grant; nothing to buy or renew. */
    | { readonly kind: 'granted' }
    | { readonly kind: 'none' };

type Plan = {
    /** The catalog plan id; a grant anchors a plan, and its floor may be an older version. */
    readonly planId?: string;
    readonly planVersionId: string;
    readonly billingOptions: { readonly monthly: string; readonly annual: string | null };
};
type Situation = PricingSituationResponse['situation'];

/**
 * Whether the trial line the card rendered from the catalog stays visible for
 * this account (HOS-1967).
 *
 * The card only ever renders a trial line when the public catalog's
 * `trialOffer` says the vertical offers one; this decides nothing about the
 * offer itself, only whether THIS account can still take it. It never
 * reproduces a per-vertical rule: the backend situation already encodes it.
 *
 * - An anonymous visitor (`401`) keeps the catalog offer: nothing about them is
 *   known, and the catalog read that produced the line did succeed.
 * - Any other failed read hides it: on a failed read the web promises nothing.
 * - `FIRST_USE` is the only situation in which publishing starts the trial.
 *   Every other situation, `CHECKOUT` included, charges or covers without one.
 */
export function resolvePlanCardTrialOffer({
    result
}: {
    readonly result: ApiResult<PricingSituationResponse> | null;
}): boolean {
    if (result === null) return false;
    if (!result.ok) return result.error.status === 401;

    const bySituation: Record<Situation, boolean> = {
        FIRST_USE: true,
        CHECKOUT: false,
        TRIAL: false,
        SUBSCRIBED: false,
        COVERED: false,
        GRANTED: false,
        NO_PLANS: false,
        TOURIST_VIP_INHERITED: false
    };
    return bySituation[result.data.situation];
}

/** Resolve one card without reproducing any backend authorization rule. */
export function resolvePlanCardCta({
    locale,
    vertical,
    plan,
    result,
    ownsBillingUnpublishedListing = false
}: {
    readonly locale: SupportedLocale;
    readonly vertical: PricingSituationVertical;
    readonly plan: Plan;
    readonly result: ApiResult<PricingSituationResponse> | null;
    /**
     * HOS-1977: the host owns a listing the system took down for billing
     * (see {@link hasBillingUnpublishedListing}). Only `FIRST_USE` reads it.
     */
    readonly ownsBillingUnpublishedListing?: boolean;
}): PlanCardCtaView {
    const none: PlanCardCtaView = { kind: 'none' };
    if (!result?.ok) {
        if (result?.error.status === 401 && vertical === 'tourist') return checkout();
        return none;
    }
    const parsed = result.data;
    const bySituation: Record<Situation, () => PlanCardCtaView> = {
        CHECKOUT: () => checkout(),
        TRIAL: () => checkout(),
        // HOS-1977: an unspent trial plus a billing-unpublished listing means
        // the way out is republishing it (PB1 starts the trial). Nothing to
        // charge here, so the CTA leads to the listing card, not to checkout.
        FIRST_USE: () => {
            const listingsPath = LISTINGS_PATH_BY_PRICING_VERTICAL[vertical];
            return ownsBillingUnpublishedListing && listingsPath
                ? { kind: 'republish', href: buildUrl({ locale, path: listingsPath }) }
                : none;
        },
        NO_PLANS: () => none,
        COVERED: () => none,
        // HOS-2665: the granted plan is the person's current plan, with no purchase or renewal.
        // Other cards stay as COVERED did: nothing is offered over a grant from this page.
        GRANTED: () =>
            parsed.situation === 'GRANTED' && isGrantedPlan({ plan, granted: parsed })
                ? { kind: 'granted' }
                : none,
        TOURIST_VIP_INHERITED: () => ({ kind: 'vipInherited' }),
        SUBSCRIBED: () => {
            if (parsed.situation !== 'SUBSCRIBED') return none;
            if (parsed.status === 'PENDING_AUTHORIZATION') {
                return checkout(
                    parsed.planVersionId === plan.planVersionId ? parsed.billingOptionId : undefined
                );
            }
            if (parsed.planVersionId === plan.planVersionId) {
                return {
                    kind: 'current',
                    changeOptions: PRICING_PLAN_CHANGE_OFFER[parsed.status]
                        ? [plan.billingOptions.monthly, plan.billingOptions.annual].filter(
                              (id): id is string => !!id && id !== parsed.billingOptionId
                          )
                        : []
                };
            }
            if (!PRICING_PLAN_CHANGE_OFFER[parsed.status]) return none;
            const optionIds = [
                plan.billingOptions.monthly,
                ...(plan.billingOptions.annual ? [plan.billingOptions.annual] : [])
            ].filter((id) => id !== parsed.billingOptionId);
            return optionIds.length ? { kind: 'planChange', optionIds } : none;
        }
    };
    return bySituation[parsed.situation]();

    function checkout(resumeBillingOptionId?: string): PlanCardCtaView {
        const monthlyBillingOptionId = plan.billingOptions.monthly;
        const links = [
            {
                cycle: 'monthly' as const,
                href: buildSignupCheckoutHref({
                    locale,
                    billingOptionId: monthlyBillingOptionId
                }),
                resumes: monthlyBillingOptionId === resumeBillingOptionId
            },
            ...(plan.billingOptions.annual
                ? [
                      {
                          cycle: 'annual' as const,
                          href: buildSignupCheckoutHref({
                              locale,
                              billingOptionId: plan.billingOptions.annual
                          }),
                          resumes: plan.billingOptions.annual === resumeBillingOptionId
                      }
                  ]
                : [])
        ];
        return { kind: 'checkout', links };
    }
}

/**
 * Whether a catalog card is the plan a permanent grant holds (HOS-2665). The
 * plan id decides when the card carries it; the version is the fallback.
 */
export function isGrantedPlan({
    plan,
    granted
}: {
    readonly plan: { readonly planId?: string; readonly planVersionId?: string };
    readonly granted: Extract<PricingSituationResponse, { situation: 'GRANTED' }>;
}): boolean {
    return plan.planId
        ? plan.planId === granted.planId
        : plan.planVersionId === granted.planVersionId;
}

const situationPromises = new Map<
    PricingSituationVertical,
    Promise<ApiResult<PricingSituationResponse>>
>();
/** Load one situation promise per vertical for all cards on the page. */
export function loadPricingSituation({
    vertical
}: {
    readonly vertical: PricingSituationVertical;
}): Promise<ApiResult<PricingSituationResponse>> {
    let pending = situationPromises.get(vertical);
    if (!pending) {
        pending = billingSubscriptionApi.pricingSituation({ vertical, cookieHeader: undefined });
        situationPromises.set(vertical, pending);
    }
    return pending;
}

/** Clear memoized reads between isolated tests. */
export function resetPricingSituationCacheForTests(): void {
    situationPromises.clear();
    listingNoticesPromises.clear();
}

/**
 * Whether the host owns at least one listing in `UNPUBLISHED_BY_BILLING`, read
 * from `GET /protected/publish/listing-notices/{vertical}` (HOS-1977). A failed
 * or malformed read is `false`: the plans page promises nothing it could not
 * confirm.
 */
export function hasBillingUnpublishedListing({
    result
}: {
    readonly result: ApiResult<ListingNoticesResponse>;
}): boolean {
    if (!result.ok || !Array.isArray(result.data?.items)) return false;
    return result.data.items.some(
        (item) => item.publicationStatus === PublicationStatusEnum.UNPUBLISHED_BY_BILLING
    );
}

const listingNoticesPromises = new Map<
    PricingSituationVertical,
    Promise<ApiResult<ListingNoticesResponse> | null>
>();

/** Read the host's listings once per vertical for all cards on the page; `null` when it failed. */
function loadListingNotices({
    vertical
}: {
    readonly vertical: PricingSituationVertical;
}): Promise<ApiResult<ListingNoticesResponse> | null> {
    const slug = PUBLISH_SLUG_BY_PRICING_VERTICAL[vertical];
    if (!slug) return Promise.resolve(null);
    let pending = listingNoticesPromises.get(vertical);
    if (!pending) {
        pending = Promise.resolve()
            .then(() => publishApi.listingNotices({ vertical: slug, cookieHeader: undefined }))
            .catch(() => {
                // A rejected read is not cached: the next card retries.
                listingNoticesPromises.delete(vertical);
                return null;
            });
        listingNoticesPromises.set(vertical, pending);
    }
    return pending;
}

/** Whether the host owns a billing-unpublished listing. */
export async function loadBillingUnpublishedListing({
    vertical
}: {
    readonly vertical: PricingSituationVertical;
}): Promise<boolean> {
    const result = await loadListingNotices({ vertical });
    return result !== null && hasBillingUnpublishedListing({ result });
}

/**
 * What the owner loaded in their complexes and hotels (HOS-55), only where the card offers to
 * choose its plan. `null` when there is nothing to say: the card then shows no label.
 *
 * @param input.vertical - The vertical of the pricing page
 * @param input.situation - The situation already read; an anonymous visitor never gets here
 */
export async function loadPricingUnitUsage({
    vertical,
    situation
}: {
    readonly vertical: PricingSituationVertical;
    readonly situation: ApiResult<PricingSituationResponse>;
}): Promise<UnitUsage | null> {
    if (vertical !== 'accommodation' || !situation.ok) return null;
    if (!['CHECKOUT', 'TRIAL', 'SUBSCRIBED'].includes(situation.data.situation)) return null;
    return readUnitUsage({ result: (await loadListingNotices({ vertical })) ?? undefined });
}
