/**
 * @file conversion-plan-context.ts
 * @description What the page of a proposal reads of the owner's plan (HOS-55). Server side. A read
 * that fails is said as such: it never becomes "you have no plan".
 */

import { LimitKeyEnum, PublicPlanCatalogResponseSchema, VerticalEnum } from '@repo/schemas';
import { apiClient } from '@/lib/api/client';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { getPlanName } from '@/lib/billing/plan-name';
import { formatSelfCancelDate, parseOwnSubscriptions } from '@/lib/billing/self-cancel';
import { loadUnitUsage, type UnitFamily, type UnitUsage } from '@/lib/billing/unit-usage';
import { createTranslations, type SupportedLocale, type TranslationFn } from '@/lib/i18n';
import type {
    ConversionPlanContext,
    ConversionPlanOption,
    OwnerPlanNow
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
    const live = rows.find(isCovering);
    const grant = own.permanentGrants?.find(
        ({ vertical }) => vertical === VerticalEnum.ACCOMMODATION
    );
    if (!live && grant) {
        return { state: 'LIVE', name: getPlanName({ plan: grant.plan, t }), scheduled: null };
    }
    const row = live ?? rows.find(isInactive);
    if (!row) return { state: 'NONE' };
    return {
        state: live ? 'LIVE' : 'INACTIVE',
        name: getPlanName({ plan: row.plan, t }),
        scheduled: readScheduled({ change: row.scheduledChange, locale, t })
    };
}

/** The change that waits for its date, in words. */
function readScheduled({
    change,
    locale,
    t
}: {
    readonly change: OwnSubscription['scheduledChange'];
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}) {
    const date = change ? formatSelfCancelDate({ iso: change.effectiveAt, locale }) : null;
    if (!change || !date) return null;
    return {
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
    const [own, options, usage] = await Promise.all([
        billingSubscriptionApi
            .listMine({ cookieHeader })
            .then((result) => parseOwnSubscriptions({ result }))
            .catch(() => null),
        loadPlanOptions({ t }).catch(() => null),
        loadUnitUsage({ cookieHeader })
    ]);
    return {
        now: readOwnerPlanNow({ own, locale }),
        options,
        loaded: usage ? readLoaded({ usage }) : null
    };
}
