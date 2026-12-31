/**
 * Offering is not activation (HOS-4542, D52): the one classifier that tells which of the rows
 * {@link findAgreementBlockers} returns only warn an offer and which still refuse it.
 *
 * Activation never goes through here: authorize, the first MANUAL registration and the return of
 * the children keep reading the raw blockers.
 *
 * @module services/billing/agreement/classify-agreement-offer-warnings
 */
import { type DrizzleClient, inArray, subscriptions } from '@repo/db';
import type { VerticalEnum } from '@repo/schemas';
import type { AgreementBlockingRow } from './find-agreement-blockers';

/** A title the customer has to settle before the offer can be activated. */
export interface AgreementOfferWarning {
    readonly reason:
        | 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
        | 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT';
    readonly row: AgreementBlockingRow & { readonly vertical: VerticalEnum };
    /** ISO instant the title's service already ends; `null` when unknown, never guessed. */
    readonly serviceEndsAt: string | null;
}

/**
 * Splits the offer-time blockers. A title in a vertical of the offer warns. A row outside those
 * verticals is the live tourist PRINCIPAL a VIP-inheriting line would sell twice (D18), which
 * stays a refusal.
 *
 * @param input.db - Client or transaction of the caller
 * @param input.rows - What {@link findAgreementBlockers} answered at `OFFER`
 * @param input.lineVerticals - Verticals of the offered lines
 */
export async function classifyAgreementOfferBlockers(input: {
    readonly db: DrizzleClient;
    readonly rows: readonly AgreementBlockingRow[];
    readonly lineVerticals: readonly string[];
}): Promise<{
    readonly warnings: readonly AgreementOfferWarning[];
    readonly blocking: readonly AgreementBlockingRow[];
}> {
    const { db, rows, lineVerticals } = input;
    const inLine = rows.filter((row) => lineVerticals.includes(row.vertical));
    const blocking = rows.filter((row) => !lineVerticals.includes(row.vertical));
    const subscriptionIds = inLine
        .filter((row) => row.kind === 'SUBSCRIPTION')
        .map((row) => row.id);
    const ends =
        subscriptionIds.length === 0
            ? []
            : await db
                  .select({ id: subscriptions.id, serviceEndsAt: subscriptions.serviceEndsAt })
                  .from(subscriptions)
                  .where(inArray(subscriptions.id, subscriptionIds));
    const endById = new Map(ends.map((row) => [row.id, row.serviceEndsAt]));
    const warnings = inLine.map(
        (row): AgreementOfferWarning => ({
            reason:
                row.kind === 'SUBSCRIPTION'
                    ? 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
                    : 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
            row: { ...row, vertical: row.vertical as VerticalEnum },
            serviceEndsAt: endById.get(row.id)?.toISOString() ?? null
        })
    );
    return { warnings, blocking };
}
