/**
 * @file conversion-plan-context.ts
 * @description What the page of a proposal reads of the owner's plan (HOS-55). Server side. A read
 * that fails is said as such: it never becomes "you have no plan".
 */

import {
    LimitKeyEnum,
    type ListingNoticesResponse,
    PublicationStatusEnum,
    PublicPlanCatalogResponseSchema,
    VerticalEnum
} from '@repo/schemas';
import { apiClient } from '@/lib/api/client';
import { billingSubscriptionApi, publishApi } from '@/lib/api/endpoints-protected';
import type { ApiResult } from '@/lib/api/types';
import { getPlanName } from '@/lib/billing/plan-name';
import { formatSelfCancelDate, parseOwnSubscriptions } from '@/lib/billing/self-cancel';
import { readUnitUsage, type UnitFamily, type UnitUsage } from '@/lib/billing/unit-usage';
import { createTranslations, type SupportedLocale, type TranslationFn } from '@/lib/i18n';
import type {
    ConversionPlanContext,
    ConversionPlanOption,
    OwnerListing,
    OwnerPlanNow,
    PlanChangeWay,
    ScheduledPlanChange
} from '@/lib/units/conversion-plan';

type OwnSubscriptions = NonNullable<ReturnType<typeof parseOwnSubscriptions>>;

type OwnSubscription = OwnSubscriptions['subscriptions'][number];

/** Whether the plan of a subscription covers something now. Courtesy months keep it covering. */
function isCovering({ status, pause }: OwnSubscription): boolean {
    return (
        status === 'ACTIVE' ||
        status === 'GRACE_PERIOD' ||
        status === 'CANCEL_SCHEDULED' ||
        (status === 'PAUSED' && pause?.reason === 'COURTESY')
    );
}

/** Whether a subscription exists and covers nothing now. */
function isInactive({ status }: OwnSubscription): boolean {
    return status === 'SUSPENDED' || status === 'PAUSED';
}

/**
 * How the owner gets another plan from a subscription. The page of the subscription only offers the
 * change on an ACTIVE one, and the server refuses it to who pays by hand.
 */
function readChangeWay({
    row: { status, pause, paymentMethod, succession },
    locale
}: {
    readonly row: OwnSubscription;
    readonly locale: SupportedLocale;
}): PlanChangeWay {
    const of = (kind: PlanChangeWay['kind'], iso?: string | null): PlanChangeWay => ({
        kind,
        date: iso ? formatSelfCancelDate({ iso, locale }) : null
    });
    if (paymentMethod === 'MANUAL') return of('MANUAL');
    if (status === 'CANCEL_SCHEDULED') return of('ENDING');
    if (succession?.checkoutOpen) return of('CHECKOUT_OPEN');
    if (status === 'GRACE_PERIOD') return of('GRACE');
    if (status === 'PAUSED') {
        return pause?.reason === 'COURTESY' ? of('COURTESY', pause.planChangeFrom) : of('PAUSED');
    }
    return of(status === 'SUSPENDED' ? 'SUSPENDED' : 'OPEN');
}

/**
 * What the owner has contracted for accommodations.
 *
 * @param input.own - The subscriptions, or `null` when they could not be read
 * @param input.locale - Page locale
 */
export function readOwnerPlanNow({
    own,
    locale
}: {
    readonly own: OwnSubscriptions | null;
    readonly locale: SupportedLocale;
}): OwnerPlanNow {
    if (!own) return { state: 'UNREAD' };
    const { t } = createTranslations(locale);
    const rows = own.subscriptions.filter(
        ({ vertical }) => vertical === VerticalEnum.ACCOMMODATION
    );
    const live = rows.find(({ status }) => status === 'ACTIVE') ?? rows.find(isCovering);
    const grant = own.permanentGrants?.find(
        ({ vertical }) => vertical === VerticalEnum.ACCOMMODATION
    );
    // A gift stays when a cancelled subscription ends.
    if (grant && (!live || live.status === 'CANCEL_SCHEDULED')) {
        return {
            state: 'LIVE',
            slug: grant.plan.slug,
            name: getPlanName({ plan: grant.plan, t }),
            change: { kind: 'GRANTED', date: null },
            scheduled: null
        };
    }
    const row = live ?? rows.find(isInactive);
    if (!row) return { state: 'NONE' };
    return {
        state: live ? 'LIVE' : 'INACTIVE',
        slug: row.plan.slug,
        name: getPlanName({ plan: row.plan, t }),
        change: readChangeWay({ row, locale }),
        scheduled: readScheduled({ row, locale, t })
    };
}

/** The change, or the end, that waits for its date. */
function readScheduled({
    row: { status, serviceEndsAt, scheduledChange: change },
    locale,
    t
}: {
    readonly row: OwnSubscription;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): ScheduledPlanChange | null {
    if (status === 'CANCEL_SCHEDULED') {
        const end = serviceEndsAt ? formatSelfCancelDate({ iso: serviceEndsAt, locale }) : null;
        return end ? { kind: 'END', date: end, slug: null, name: null } : null;
    }
    const date = change ? formatSelfCancelDate({ iso: change.effectiveAt, locale }) : null;
    if (!change || !date) return null;
    return {
        kind: 'CHANGE',
        date,
        slug: change.target?.slug ?? null,
        name: change.target ? getPlanName({ plan: change.target, t }) : null
    };
}

/** The accommodation plans on sale, in the order they are sold. */
async function loadPlanOptions({
    t
}: {
    readonly t: TranslationFn;
}): Promise<readonly ConversionPlanOption[] | null> {
    const catalog = await apiClient.get<unknown>({
        path: '/api/v1/public/plan-catalog',
        params: { vertical: 'accommodation' }
    });
    const parsed = catalog.ok ? PublicPlanCatalogResponseSchema.safeParse(catalog.data) : null;
    if (!parsed?.success) return null;
    return parsed.data.plans
        .filter(({ billingOptions }) => billingOptions.length > 0)
        .sort((a, b) => a.pricingOrder - b.pricingOrder)
        .map((plan) => ({
            slug: plan.slug,
            name: getPlanName({ plan: { slug: plan.slug, name: plan.name }, t }),
            complexUnits: plan.limits[LimitKeyEnum.MAX_COMPLEX_UNITS] ?? 0,
            hotelRooms: plan.limits[LimitKeyEnum.MAX_HOTEL_ROOMS] ?? 0,
            photosPerUnit: plan.limits[LimitKeyEnum.MAX_PHOTOS_PER_UNIT] ?? 0
        }));
}

/** The units loaded in each family. */
function readLoaded({ usage }: { readonly usage: UnitUsage }) {
    const of = (family: UnitFamily): number =>
        usage.families.find((entry) => entry.family === family)?.loaded ?? 0;
    return { complexUnits: of('COMPLEX'), hotelRooms: of('HOTEL') };
}

/** The listings of the owner today. `null` when the answer cannot be used. */
function readListings({
    result
}: {
    readonly result: ApiResult<ListingNoticesResponse> | null;
}): readonly OwnerListing[] | null {
    if (!result?.ok || !Array.isArray(result.data?.items)) return null;
    const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING } = PublicationStatusEnum;
    return result.data.items.map(({ listingId, name, publicationStatus }) => ({
        id: listingId,
        name,
        isDraft: publicationStatus === DRAFT,
        isPublished: publicationStatus === PUBLISHED || publicationStatus === UNPUBLISHED_BY_BILLING
    }));
}

/**
 * Loads what the page says of plans.
 *
 * @param input.cookieHeader - The session cookie
 * @param input.locale - Page locale
 * @returns Each part, or the mark that it could not be read. Never throws
 */
export async function loadConversionPlanContext({
    cookieHeader,
    locale
}: {
    readonly cookieHeader?: string;
    readonly locale: SupportedLocale;
}): Promise<ConversionPlanContext> {
    const { t } = createTranslations(locale);
    const [own, options, notices] = await Promise.all([
        billingSubscriptionApi
            .listMine({ cookieHeader })
            .then((result) => parseOwnSubscriptions({ result }))
            .catch(() => null),
        loadPlanOptions({ t }).catch(() => null),
        publishApi.listingNotices({ vertical: 'accommodation', cookieHeader }).catch(() => null)
    ]);
    const usage = notices ? readUnitUsage({ result: notices }) : null;
    return {
        now: readOwnerPlanNow({ own, locale }),
        options,
        loaded: usage ? readLoaded({ usage }) : null,
        listings: readListings({ result: notices })
    };
}
