import {
    agreementVersions,
    and,
    type DrizzleClient,
    eq,
    inArray,
    or,
    subscriptions
} from '@repo/db';
import { alias } from 'drizzle-orm/pg-core';
import { agreementAmountAt } from '../agreement/agreement-amount-at.js';

/** What the agreement behind one row says. `terms` is null when no single version is in force. */
export interface AgreementRowFacts {
    readonly agreementId: string;
    readonly terms: {
        readonly amountMinor: number;
        readonly currency: string;
        readonly cycle: string;
    } | null;
}

/**
 * Reads, for agreement payers and their children, the agreement and the version in force of the
 * paying row (HOS-3765). Two queries whatever the number of rows. A row that is neither, or whose
 * payer is missing, gets no entry.
 *
 * @param input - Subscription ids of payers (`ACUERDO`) and children, and the connection.
 * @returns The facts by subscription id; a child answers with its payer's facts.
 */
export async function readAgreementRowFacts(input: {
    readonly subscriptionIds: readonly string[];
    readonly db: DrizzleClient;
}): Promise<ReadonlyMap<string, AgreementRowFacts>> {
    const { db } = input;
    if (input.subscriptionIds.length === 0) return new Map();
    const payer = alias(subscriptions, 'agreement_payer');
    const rows = await db
        .select({
            subscriptionId: subscriptions.id,
            paymentMethod: payer.paymentMethod,
            createdAt: payer.createdAt,
            versionId: payer.agreementVersionId,
            agreementId: agreementVersions.agreementId
        })
        .from(subscriptions)
        .innerJoin(
            payer,
            or(
                eq(payer.id, subscriptions.payerSubscriptionId),
                and(eq(payer.id, subscriptions.id), eq(subscriptions.class, 'ACUERDO'))
            )
        )
        .innerJoin(agreementVersions, eq(agreementVersions.id, payer.agreementVersionId))
        .where(inArray(subscriptions.id, [...input.subscriptionIds]));
    if (rows.length === 0) return new Map();
    const versions = await db
        .select()
        .from(agreementVersions)
        .where(
            inArray(agreementVersions.agreementId, [
                ...new Set(rows.map(({ agreementId }) => agreementId))
            ])
        );
    return new Map(
        rows.map((row): [string, AgreementRowFacts] => {
            const { agreementId, versionId, createdAt, paymentMethod } = row;
            const own = versions.filter((version) => version.agreementId === agreementId);
            const amount =
                versionId && (paymentMethod === 'CARD' || paymentMethod === 'MANUAL')
                    ? agreementAmountAt({
                          versions: own,
                          payer: { paymentMethod, createdAt, agreementVersionId: versionId },
                          at: createdAt,
                          purpose: { kind: 'AUTHORIZATION' }
                      })
                    : null;
            const version = own.find(({ id }) => id === versionId);
            const terms =
                amount?.kind === 'COMPARABLE' && version
                    ? {
                          amountMinor: amount.amountMinor,
                          currency: amount.currency,
                          cycle: version.cycle
                      }
                    : null;
            return [row.subscriptionId, { agreementId, terms }];
        })
    );
}

/**
 * What a MANUAL agreement's already-open installment asks for: the amount of the version in force
 * at its period start, not today's (HOS-3767). An installment is open once its date has arrived.
 * Two queries whatever the number of payers.
 *
 * @param input - The running charges, the instant, and the connection.
 * @returns The amount by payer id, null when no single version covers the period. A charge that
 *   is not a due MANUAL agreement installment gets no entry.
 */
export async function readOpenAgreementInstallmentAmounts(input: {
    readonly charges: readonly {
        readonly subscriptionId: string;
        readonly nextChargeAt: Date | null;
    }[];
    readonly now: Date;
    readonly db: DrizzleClient;
}): Promise<ReadonlyMap<string, number | null>> {
    const { db, now } = input;
    const due = new Map(
        input.charges.flatMap(({ subscriptionId, nextChargeAt }) =>
            nextChargeAt && nextChargeAt <= now ? [[subscriptionId, nextChargeAt] as const] : []
        )
    );
    if (due.size === 0) return new Map();
    const payers = await db
        .select({
            id: subscriptions.id,
            createdAt: subscriptions.createdAt,
            versionId: agreementVersions.id,
            agreementId: agreementVersions.agreementId
        })
        .from(subscriptions)
        .innerJoin(agreementVersions, eq(agreementVersions.id, subscriptions.agreementVersionId))
        .where(
            and(
                inArray(subscriptions.id, [...due.keys()]),
                eq(subscriptions.paymentMethod, 'MANUAL')
            )
        );
    if (payers.length === 0) return new Map();
    const versions = await db
        .select()
        .from(agreementVersions)
        .where(
            inArray(agreementVersions.agreementId, [
                ...new Set(payers.map(({ agreementId }) => agreementId))
            ])
        );
    return new Map(
        payers.map((payer): [string, number | null] => {
            const periodStart = due.get(payer.id) ?? now;
            const amount = agreementAmountAt({
                versions: versions.filter(({ agreementId }) => agreementId === payer.agreementId),
                payer: {
                    paymentMethod: 'MANUAL',
                    createdAt: payer.createdAt,
                    agreementVersionId: payer.versionId
                },
                at: periodStart,
                purpose: { kind: 'PERIOD', chargeCreatedAt: periodStart }
            });
            return [payer.id, amount.kind === 'COMPARABLE' ? amount.amountMinor : null];
        })
    );
}
