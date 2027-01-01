import { type SQL, sql } from 'drizzle-orm';
import { hostTrades } from '../../schemas/host-trade/host_trade.dbschema.ts';
import { hostTradeCategories } from '../../schemas/host-trade/host-trade-category.dbschema.ts';
import { rHostTradeCategory } from '../../schemas/host-trade/r_host_trade_category.dbschema.ts';
import { partners } from '../../schemas/partner/partner.dbschema.ts';
import { partnerTypes } from '../../schemas/partner/partner-type.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { addons } from '../../schemas/vertical/addon-catalog.dbschema.ts';
import { billingOptions } from '../../schemas/vertical/billing-option.dbschema.ts';
import { manualPayments } from '../../schemas/vertical/manual-payment.dbschema.ts';
import { plans } from '../../schemas/vertical/plan-catalog.dbschema.ts';
import { receipts } from '../../schemas/vertical/receipt.dbschema.ts';
import { subscriptions } from '../../schemas/vertical/subscription.dbschema.ts';

/** What identifies a person. `null` as a whole when the join found nobody. */
export const PERSON_COLUMNS = {
    displayName: users.displayName,
    firstName: users.firstName,
    lastName: users.lastName,
    email: users.email,
    deletedAt: users.deletedAt
} as const;

/** What a subscription sells: a plan, or an add-on when it is a complement. */
export const SUBSCRIPTION_COLUMNS = {
    vertical: subscriptions.vertical,
    status: subscriptions.status,
    cycle: billingOptions.cycle,
    planName: plans.name,
    planSlug: plans.slug,
    addonName: addons.name
} as const;

/** The trades of a provider, in Spanish and in catalog order. Correlates with `host_trades`. */
export const hostTradeCategoryNames: SQL<string | null> = sql<string | null>`(
    SELECT string_agg(${hostTradeCategories.nameI18n}->>'es', ', ' ORDER BY ${hostTradeCategories.displayWeight} DESC, ${hostTradeCategories.slug})
    FROM ${rHostTradeCategory}
    JOIN ${hostTradeCategories} ON ${hostTradeCategories.id} = ${rHostTradeCategory.categoryId}
    WHERE ${rHostTradeCategory.hostTradeId} = ${hostTrades.id}
)`;

/** A partner's type, by id or, for a row HOS-2336 has not backfilled, by the legacy value. */
export const partnerTypeJoin: SQL = sql`(${partners.typeId} = ${partnerTypes.id} OR (${partners.typeId} IS NULL AND ${partners.type}::text = ${partnerTypes.slug}))`;

/**
 * The amounts frozen in the first receipt of a manual payment, unparsed. The table stores no
 * amount, and the price of the period does not prove what was transferred.
 */
export const manualPaymentReceiptAmounts: SQL<unknown> = sql<unknown>`(
    SELECT ${receipts.dataSnapshot}->'amounts'
    FROM ${receipts}
    WHERE ${receipts.manualPaymentId} = ${manualPayments.id}
        AND jsonb_typeof(${receipts.dataSnapshot}->'amounts') = 'object'
    ORDER BY ${receipts.issuedAt}, ${receipts.receiptNumber}
    LIMIT 1
)`;
