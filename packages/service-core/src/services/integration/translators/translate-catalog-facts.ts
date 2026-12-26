import type { CatalogChangedData, VerticalEnum } from '@repo/schemas';
import type {
    IntegrationEventDraft,
    IntegrationFact,
    IntegrationTranslator
} from '../integration-translator.types';
import { type FactRow, factBoolean, factColumnChanged, factDate, factString } from './fact-values';
import type { IntegrationReadPort } from './integration-read-port';

/** One `catalog.changed` draft (contract v1: `subject.userId` is always null). */
function catalogChanged(input: {
    readonly fact: IntegrationFact;
    readonly reason: CatalogChangedData['reason'];
    readonly vertical: string | null;
}): IntegrationEventDraft {
    return {
        type: 'catalog.changed',
        occurredAt: input.fact.capturedAt,
        subject: { userId: null, vertical: input.vertical as VerticalEnum | null },
        naturalKey: `catalog.changed:${input.reason}:${input.fact.rowId}:${input.fact.txid}:${input.fact.id}`,
        data: { reason: input.reason }
    };
}

/**
 * `billing_option` (spec 7.3): a new option or a new `amount` → `catalog.changed`
 * `price_set`, for the vertical of the option's plan version. Emitted for every
 * option, sellable or not: the event only tells the client to re-read the catalog,
 * and a missed change would be worse than a needless re-read.
 */
export const translateBillingOptionFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact,
    read
}) => {
    const planVersionId = factString({ row: fact.new, column: 'plan_version_id' });
    const vertical = planVersionId ? await read.readPlanVersionVertical({ planVersionId }) : null;
    return [catalogChanged({ fact, reason: 'price_set', vertical })];
};

/** Whether a plan version is on sale: sellable AND current (what the catalog serves). */
function isOffered(row: FactRow): boolean {
    return factBoolean({ row, column: 'sellable' }) && factBoolean({ row, column: 'current' });
}

/**
 * `plan_version` (spec 7.3): the version enters the sellable current set →
 * `plan_published`; it leaves it → `plan_retired`. A change of `sellable` or
 * `current` that keeps it in (or out of) that set emits nothing. A version of a private
 * plan (HOS-3438) never enters the catalog, so it emits nothing either.
 */
export const translatePlanVersionFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact
}) => {
    if (factString({ row: fact.new, column: 'visibility' }) === 'PRIVATE') return [];
    const vertical = factString({ row: fact.new, column: 'vertical' });
    const was = fact.op === 'UPDATE' && isOffered(fact.old);
    const is = isOffered(fact.new);
    if (was === is) return [];
    return [catalogChanged({ fact, reason: is ? 'plan_published' : 'plan_retired', vertical })];
};

/**
 * `addon_product` (spec 7.3): a live (not retired) addon inserted, re-pointed to a
 * new version or price (admin action 20 publishes a version that way), or brought
 * back → `addon_published`; `retired_at` set → `addon_retired`. An addon spans
 * several verticals, so `subject.vertical` is null.
 */
export const translateAddonProductFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact
}) => {
    const retiredNow = factDate({ row: fact.new, column: 'retired_at' }) !== null;
    if (fact.op === 'INSERT') {
        return retiredNow
            ? []
            : [catalogChanged({ fact, reason: 'addon_published', vertical: null })];
    }
    const retiredBefore = factDate({ row: fact.old, column: 'retired_at' }) !== null;
    if (retiredNow) {
        return retiredBefore
            ? []
            : [catalogChanged({ fact, reason: 'addon_retired', vertical: null })];
    }
    const republished =
        retiredBefore ||
        factColumnChanged({ old: fact.old, next: fact.new, column: 'version_id' }) ||
        factColumnChanged({ old: fact.old, next: fact.new, column: 'price' });
    return republished ? [catalogChanged({ fact, reason: 'addon_published', vertical: null })] : [];
};
