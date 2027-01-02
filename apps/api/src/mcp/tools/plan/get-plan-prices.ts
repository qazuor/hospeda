/**
 * @file get-plan-prices.ts
 * @description Tool `get_plan_prices` (HOS-2909, HOS-2922 §6.5): what the plans
 * of a vertical cost, so the assistant answers «cuánto sale el plan más caro»
 * from the catalog instead of refusing.
 *
 * It reads the same catalog the public pricing page serves
 * (`readSellablePlanCatalog`), so the figures can never differ from the page.
 * Prices are DATA in the database (G7: no price constant in code). They are
 * LIST prices: a promotional code is applied at checkout, and the tool says so.
 *
 * Public data with no resource of its own, like `get_help`: `READ_OWN`, and no
 * plan permission, since the pricing page is public too. It does NOT say what
 * plan the user has (`get_my_plan` does) and it cannot buy anything: the link
 * to the vertical's plans page is always in the answer.
 *
 * Plans for complexes and hotels (HOS-4129) say their `family`, and the caps on
 * units are told only to an account that may create complexes and hotels. A plan
 * that is not sellable is never in the catalog this reads, so it never appears.
 */

import type { Locale } from '@repo/i18n';
import { buildPortalUrl, describePortalDestination } from '@repo/portal-routes';
import { VerticalEnum } from '@repo/schemas';
import { z } from 'zod';
import { readSellablePlanCatalog } from '../../../routes/plan-catalog/public/read-sellable-catalog';
import { env } from '../../../utils/env';
import { ListingToolVerticalSchema } from '../listing/listing-services';
import { defineTool, type ToolAction, type ToolHandlerResult } from '../tool-definition';
import { canSeeUnitCaps, toUnitCaps, type UnitCap } from './unit-caps';

/** Input schema of `get_plan_prices`. One flat object. */
export const GetPlanPricesInputSchema = z
    .object({
        vertical: ListingToolVerticalSchema.describe(
            'The vertical whose plans to price: accommodation (alojamientos), venue (comer y salir) or experience (experiencias).'
        )
    })
    .strict();

/** One price of a plan. */
export interface PlanPrice {
    /** Billing cycle: `monthly`, `quarterly`, `semiannual` or `annual`. */
    readonly cycle: string;
    /** The list price in hundredths of the currency (centavos). */
    readonly amountCents: number;
    /** Currency of the price (ISO code), as the catalog stores it. */
    readonly currency: string;
    /** The same price in whole units of {@link PlanPrice.currency}, for reading aloud. */
    readonly amountMajorUnits: number;
}

/** One sellable plan. */
export interface PlanPriceItem {
    /** Plan name as the pricing page shows it. */
    readonly name: string;
    /** Plan slug. */
    readonly slug: string;
    /** Short description, when the plan has one. */
    readonly description: string | null;
    /** Its prices, shortest cycle first. */
    readonly prices: readonly PlanPrice[];
    /**
     * What the plan is for: `SINGLE` (one-unit listings), `COMPLEX` or `HOTEL`.
     * Accommodation plans only; `SINGLE` is told together with the unit caps.
     */
    readonly family?: string;
    /** Caps on units, rooms and photos per unit; present only when the plan stores some. */
    readonly unitCaps?: readonly UnitCap[];
}

/** Result of `get_plan_prices`. */
export interface GetPlanPricesResult {
    /** The vertical priced. */
    readonly vertical: string;
    /** Sellable plans in the pricing page's order (`pricingOrder`, then `rank`). */
    readonly plans: readonly PlanPriceItem[];
    /** The vertical's plans page, where the user compares and subscribes. */
    readonly action: ToolAction;
    /** What the model must keep in mind. */
    readonly note: string;
}

/** What the model is told about every price in the answer. */
export const GET_PLAN_PRICES_NOTE =
    'These are list prices. A promotional code is applied at checkout, so never promise a discount and never quote a final price. Give the plans link so the user can compare and subscribe. This tool cannot change or buy a plan.';

type SellablePlan = Awaited<ReturnType<typeof readSellablePlanCatalog>>['plans'][number];

/** Whether a plan is for complexes or hotels. */
function isUnitPlan({ family }: Pick<SellablePlan, 'family'>): boolean {
    return family === 'COMPLEX' || family === 'HOTEL';
}

/** The family and the unit caps of a plan, as far as the account may see them. */
function describeUnits({
    plan,
    showsCaps,
    locale
}: {
    readonly plan: SellablePlan;
    readonly showsCaps: boolean;
    readonly locale: Locale;
}): Pick<PlanPriceItem, 'family' | 'unitCaps'> {
    const unitCaps = showsCaps
        ? toUnitCaps({ limits: plan.limits, locale }).map(({ key: _key, ...cap }) => cap)
        : [];
    return {
        ...(plan.family && (showsCaps || isUnitPlan(plan)) ? { family: plan.family } : {}),
        ...(unitCaps.length > 0 ? { unitCaps } : {})
    };
}

/** `get_plan_prices`: read-only, `READ_OWN`, public catalog data. */
export const getPlanPricesTool = defineTool({
    name: 'get_plan_prices',
    title: 'Precios de los planes',
    description:
        'Tells what the plans of a vertical cost (accommodation, venue or experience), from the same catalog as the public pricing page. Returns "plans" in the pricing page order (not necessarily cheapest first: compare the prices yourself to find the most or least expensive), each with its name, description and "prices" per billing cycle (monthly, quarterly, semiannual, annual) with the currency, in hundredths (amountCents) and whole units (amountMajorUnits), and "action", the plans page link. An accommodation plan may say its "family": SINGLE (listings with one unit), COMPLEX (several cabins, apartments or houses under one listing) or HOTEL (hotels and hostels); never offer a plan of one family for another kind of listing, and never mention a family that no plan in the answer has: it is not for sale. It may also carry "unitCaps": how many units or rooms can be published and how many photos each unit can have, each with its "label" and "max"; "max" null means there is no limit ("maxLabel"). They are list prices: a promotional code is applied at checkout, so do not promise discounts. Use it for «cuánto sale el plan más caro», «cuánto cuesta el plan básico». It does not say which plan the user has (use get_my_plan) and cannot change or buy a plan: give the link. Always answer in Spanish and give the link.',
    inputSchema: GetPlanPricesInputSchema,
    isWrite: false,
    emailUnverifiedOperation: 'READ_OWN',
    handler: async ({ actor, input, context }): Promise<ToolHandlerResult<GetPlanPricesResult>> => {
        const catalog = await readSellablePlanCatalog({ vertical: input.vertical });
        const locale = context.locale ?? 'es';
        const showsCaps =
            input.vertical === VerticalEnum.ACCOMMODATION &&
            (await canSeeUnitCaps({ userId: actor.id }));
        const destination = { kind: 'plans', vertical: input.vertical } as const;
        return {
            data: {
                vertical: input.vertical,
                plans: catalog.plans.map((plan) => ({
                    name: plan.name,
                    slug: plan.slug,
                    description: plan.description,
                    prices: plan.billingOptions.map((option) => ({
                        cycle: option.cycle,
                        amountCents: option.amount,
                        currency: option.currency,
                        amountMajorUnits: option.amount / 100
                    })),
                    ...describeUnits({ plan, showsCaps, locale })
                })),
                action: {
                    url: buildPortalUrl({
                        destination,
                        locale: context.locale,
                        siteUrl: env.HOSPEDA_SITE_URL
                    }),
                    label: describePortalDestination({ destination })
                },
                note: GET_PLAN_PRICES_NOTE
            }
        };
    }
});
