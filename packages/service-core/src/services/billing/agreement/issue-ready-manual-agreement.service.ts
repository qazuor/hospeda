/**
 * The deferred half of a MANUAL offer (HOS-4541, AC-21.3): one that was stored with titles still
 * to settle has no family. Once nothing blocks its activation, it is issued once, under the same
 * locks and after the same declined-attempt preflight as ordinary issuance. An attempt that was
 * issued and lapsed is never recreated: staff replaces the offer.
 *
 * @module services/billing/agreement/issue-ready-manual-agreement.service
 */
import {
    accountAccessGrantModel,
    agreementModel,
    and,
    type DrizzleClient,
    eq,
    getDb,
    subscriptions
} from '@repo/db';
import { isAccountUsable } from '../../accountAccess/account-access.policy';
import { closeDeclinedAttempts } from '../subscription/close-declined-attempts';
import type { StartSubscriptionPorts } from '../subscription/start-subscription.service';
import { enqueueAgreementReady } from './agreement-ready-notice.ts';
import {
    readAgreementActivationBlock,
    reevaluateAgreementResponseWindow
} from './agreement-response-window.ts';
import { lockAgreementScope } from './agreement-scope-lock.ts';
import { assertNoUnclosedAttempt } from './assert-agreement-offerable.ts';
import { issueManualAgreementPayer } from './issue-manual-agreement-payer.ts';
import { lockCustomerRow } from './lock-customer-row.ts';
import { readOfferedVersion } from './read-offered-version.ts';

/** The offered version to issue and whose it is. */
export interface ReadyManualAgreement {
    readonly agreementId: string;
    readonly versionId: string;
    readonly customerUserId: string;
}

/** The terms of a MANUAL version that was never issued, or `null`. */
async function readUnissuedTerms(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
}) {
    const { tx, versionId } = input;
    const terms = await agreementModel.findVersionWithLines({ tx, versionId });
    if (terms?.version.paymentMethod !== 'MANUAL') return null;
    // Whatever its status: a lapsed attempt counts, so it is never recreated.
    const [payer] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(eq(subscriptions.agreementVersionId, versionId), eq(subscriptions.class, 'ACUERDO'))
        )
        .limit(1);
    return payer ? null : terms;
}

/**
 * Issues the payer, children and first installment of a waiting MANUAL offer that became free.
 * The window to pay starts now, never at the offer. It creates nothing at the provider.
 *
 * @param input - The offered version and its customer
 * @param ports - Clock, and the provider and notice that close declined card attempts
 * @returns Whether this call issued it
 * @throws {ServiceError} 409 `PREVIOUS_ATTEMPT_CLOSING` while a declined attempt is still closing
 */
export async function issueReadyManualAgreement(
    input: ReadyManualAgreement,
    ports: Pick<StartSubscriptionPorts, 'provider' | 'clock' | 'beforeCancelNotice'>
): Promise<boolean> {
    const { agreementId, versionId, customerUserId } = input;
    const db = getDb();
    const terms = await readUnissuedTerms({ tx: db, versionId });
    if (!terms || (await readAgreementActivationBlock({ tx: db, terms })).blocked) return false;
    const verticals = terms.lines.map(({ vertical }) => vertical);
    // It calls the provider, so it runs before the transaction: never under a lock.
    const confirmedDeclinedIds = await closeDeclinedAttempts(
        { userId: customerUserId, verticals },
        ports
    );
    return getDb().transaction(async (tx) => {
        await lockCustomerRow({ tx, userId: customerUserId });
        await lockAgreementScope({ tx, agreementId });
        const { offered } = await readOfferedVersion({ tx, agreementId });
        if (offered?.id !== versionId) return false;
        const fresh = await readUnissuedTerms({ tx, versionId });
        if (!fresh) return false;
        const now = ports.clock.now();
        const account = await accountAccessGrantModel.findAccountById({ id: customerUserId }, tx);
        if (!account || !isAccountUsable({ account, now })) return false;
        if ((await reevaluateAgreementResponseWindow({ tx, terms: fresh, now })) !== 'READY')
            return false;
        await assertNoUnclosedAttempt({
            tx,
            userId: customerUserId,
            verticals,
            confirmedDeclinedIds
        });
        await issueManualAgreementPayer({
            tx,
            agreement: { id: agreementId, customerUserId },
            version: { id: versionId },
            lines: fresh.lines.map(({ vertical, planVersionId }) => ({ vertical, planVersionId })),
            now
        });
        // Only an offer that waited for titles is issued here, so it is told (AC-21.4).
        await enqueueAgreementReady({ tx, terms: fresh, now });
        return true;
    });
}
