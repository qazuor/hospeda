/**
 * The expiry half of the hourly agreement job (HOS-4543, AC-19.7, AC-21.5): it brings the clock of
 * every unanswered offer up to date, closes the due ones through the same closure the customer's
 * "continue without" uses, issues the MANUAL ones whose titles were released (HOS-4541) and
 * retries the exits whose preapproval is not yet seen cancelled.
 *
 * @module services/billing/agreement/expire-agreement-offers.service
 */
import { randomUUID } from 'node:crypto';
import {
    agreementModel,
    agreementResponseStates,
    agreements,
    agreementVersions,
    and,
    eq,
    getDb,
    isNotNull,
    isNull,
    lte
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type AgreementExitPorts,
    finishAgreementExit,
    readUnconfirmedAgreementPayers,
    recordAgreementExit
} from './agreement-exit.ts';
import {
    isAgreementOfferExpired,
    reevaluateAgreementResponseWindow
} from './agreement-response-window.ts';
import { lockAgreementScope } from './agreement-scope-lock.ts';
import { issueReadyManualAgreement } from './issue-ready-manual-agreement.service.ts';
import { lockCustomerRow } from './lock-customer-row.ts';
import { readOfferedVersion } from './read-offered-version.ts';
import { closeOfferedAgreementInTx } from './withdraw-agreement.service.ts';

const logger = createLogger('expire-agreement-offers');

/** One version the run looks at. */
interface Candidate {
    readonly agreementId: string;
    readonly versionId: string;
    readonly customerUserId: string;
}

/** What one run closed (or would close on a dry run) and what failed. */
export interface AgreementOfferExpiryResult {
    readonly agreementIds: readonly string[];
    readonly failedAgreementIds: readonly string[];
}

/**
 * The columns of a candidate. A function, so importing this module reads no table: many suites
 * mock `@repo/db` with only the exports they use.
 */
const candidateColumns = () => ({
    agreementId: agreements.id,
    versionId: agreementVersions.id,
    customerUserId: agreements.customerUserId
});

/** Closes one offer if it is still due under its locks. A live payer defers it. */
async function expireOne(candidate: Candidate, ports: AgreementExitPorts): Promise<boolean> {
    const { agreementId, versionId, customerUserId } = candidate;
    const expired = await getDb().transaction(async (tx) => {
        await lockCustomerRow({ tx, userId: customerUserId });
        const scopeLock = await lockAgreementScope({ tx, agreementId });
        const { offered } = await readOfferedVersion({ tx, agreementId });
        if (offered?.id !== versionId) return false;
        const terms = await agreementModel.findVersionWithLines({ tx, versionId });
        if (!terms) return false;
        const now = ports.clock.now();
        if ((await reevaluateAgreementResponseWindow({ tx, terms, now })) !== 'DUE') return false;
        // A checkout or an installment inside its own window outlives the response deadline: the
        // window expiry (S3) closes it first.
        if (!(await isAgreementOfferExpired({ tx, versionId, now }))) return false;
        await closeOfferedAgreementInTx(
            { tx, scopeLock, versionId, closing: null, endReason: 'OFFER_EXPIRED', now },
            ports
        );
        const [unconfirmed] = await readUnconfirmedAgreementPayers({ tx, agreementId });
        await recordAgreementExit({
            tx,
            versionId,
            requestId: randomUUID(),
            payerSubscriptionId: unconfirmed?.subscriptionId ?? null,
            kind: 'EXPIRY',
            now
        });
        return true;
    });
    if (expired) await finishAgreementExit(candidate, ports);
    return expired;
}

/**
 * Reevaluates and expires unanswered offers, then retries unfinished exits. Two overlapping runs
 * are harmless: the customer lock serializes them and the second finds nothing offered.
 *
 * @param input.dryRun - Report the offers past their deadline and write nothing
 * @param input.signal - The job's budget; no new agreement starts once it aborts
 * @param ports - Provider, clock and the closure sinks
 * @returns The expired agreements and those that failed, retried next run
 */
export async function expireAgreementOffers(
    input: { readonly dryRun: boolean; readonly signal?: AbortSignal },
    ports: AgreementExitPorts
): Promise<AgreementOfferExpiryResult> {
    const db = getDb();
    const offered = and(
        eq(agreements.status, 'OFFERED'),
        eq(agreementVersions.status, 'OFFERED'),
        eq(agreementVersions.changeKind, 'INITIAL')
    );
    const base = () =>
        db
            .select(candidateColumns())
            .from(agreementVersions)
            .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId));
    if (input.dryRun) {
        const due = await base()
            .innerJoin(
                agreementResponseStates,
                eq(agreementResponseStates.agreementVersionId, agreementVersions.id)
            )
            .where(and(offered, lte(agreementResponseStates.responseExpiresAt, ports.clock.now())));
        return { agreementIds: due.map((row) => row.agreementId), failedAgreementIds: [] };
    }
    const agreementIds: string[] = [];
    const failedAgreementIds: string[] = [];
    const run = async (candidate: Candidate, work: () => Promise<boolean>) => {
        if (input.signal?.aborted) return;
        try {
            if (await work()) agreementIds.push(candidate.agreementId);
        } catch (error) {
            failedAgreementIds.push(candidate.agreementId);
            logger.error(
                {
                    agreementId: candidate.agreementId,
                    errorName: error instanceof Error ? error.name : typeof error
                },
                'Agreement offer expiry failed; retried next run',
                { capture: true }
            );
        }
    };
    const unfinished = await base()
        .innerJoin(
            agreementResponseStates,
            eq(agreementResponseStates.agreementVersionId, agreementVersions.id)
        )
        .where(
            and(
                isNotNull(agreementResponseStates.exitRequestedAt),
                isNull(agreementResponseStates.exitCompletedAt)
            )
        );
    for (const candidate of unfinished)
        await run(candidate, async () => {
            await finishAgreementExit(candidate, ports);
            return false;
        });
    for (const candidate of await base().where(offered))
        await run(candidate, async () => {
            if (await expireOne(candidate, ports)) return true;
            // The only reevaluation nobody has to ask for: without it a released MANUAL offer
            // would wait forever (AC-21.3).
            await issueReadyManualAgreement(candidate, ports);
            return false;
        });
    return { agreementIds, failedAgreementIds };
}
