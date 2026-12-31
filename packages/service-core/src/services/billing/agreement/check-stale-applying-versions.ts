/**
 * Check (c) of the agreement consistency job (HOS-3384, AC-8.9): a price decrease left `APPLYING`
 * longer than `applyingStaleHours` is promoted when the provider already charges it, and marked
 * otherwise. It never fails a version on its own.
 */
import type { Clock } from '@repo/billing-verticals-contract';
import {
    type DrizzleClient,
    findStaleApplyingAgreementVersions,
    type StaleApplyingAgreementVersionRow
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { readAgreementDefaults } from '../../platformSettings/agreement-settings.reader';
import type { AgreementCheckResult } from './agreement-consistency-check.ts';
import type { AgreementAmountConfirmation } from './confirm-agreement-amount.ts';
import { readAgreementProviderAmount } from './read-agreement-provider-amount.ts';
import { settleAgreementAmountConfirmation } from './settle-agreement-amount-confirmation.ts';

const logger = createLogger('agreement-stale-applying-check');
const HOUR_MS = 3_600_000;

/** Provider and clock of the reads of check (c). */
export interface AgreementProviderReadPorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
}

/** Reads one payer's preapproval, then writes what it shows in one re-validated transaction. */
async function checkVersion(input: {
    readonly db: DrizzleClient;
    readonly now: Date;
    readonly row: StaleApplyingAgreementVersionRow;
    readonly ports: AgreementProviderReadPorts;
}): Promise<boolean> {
    const { db, now, row, ports } = input;
    const { agreementId, versionId, payerId } = row;
    const authorizationId = row.authorizationId ?? undefined;
    const read = authorizationId
        ? await readAgreementProviderAmount(
              { authorizationId, payerSubscriptionId: payerId },
              ports
          )
        : null;
    const confirmation: AgreementAmountConfirmation =
        read?.amountMinor === row.amountMinor
            ? { outcome: 'CONFIRMED', nextChargeAt: read.nextChargeAt }
            : { outcome: 'UNKNOWN' };
    const settled = await db.transaction((tx) =>
        settleAgreementAmountConfirmation({
            tx,
            agreementId,
            versionId,
            payerId,
            authorizationId,
            actor: { type: 'job' },
            confirmation,
            now
        })
    );
    if (settled !== 'SETTLED') return false;
    if (confirmation.outcome === 'UNKNOWN')
        logger.error(
            {
                error: new Error('Agreement price decrease is stuck applying'),
                payerSubscriptionId: payerId,
                versionId
            },
            'Agreement price decrease is stuck applying',
            { capture: true }
        );
    return true;
}

/**
 * Settles each stale `APPLYING` version on its own: the provider is read before the transaction
 * that writes, and one version failing stops nothing else. The `subscriptionIds` of the result are
 * the payers promoted or marked.
 *
 * @param input.signal - The job's budget; the pass stops before the next version when it aborts
 * @param input.ports - Required when there is something to read
 * @throws {ServiceError} `INTERNAL_ERROR` when a stale version exists and the ports are missing
 */
export async function checkStaleApplyingVersions(input: {
    readonly db: DrizzleClient;
    readonly now: Date;
    readonly dryRun: boolean;
    readonly signal?: AbortSignal;
    readonly ports?: AgreementProviderReadPorts;
}): Promise<AgreementCheckResult> {
    const { db, now, dryRun, signal, ports } = input;
    const { applyingStaleHours } = await readAgreementDefaults({ tx: db });
    const rows = await findStaleApplyingAgreementVersions({
        before: new Date(now.getTime() - applyingStaleHours * HOUR_MS),
        db
    });
    // A dry run neither writes nor calls the provider.
    if (dryRun) return { subscriptionIds: rows.map((row) => row.payerId), failedPayerIds: [] };
    if (rows.length > 0 && !ports)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Agreement consistency check (c) cannot read the provider without its ports',
            undefined,
            'AGREEMENT_CONSISTENCY_PROVIDER_PORT_MISSING'
        );
    const subscriptionIds: string[] = [];
    const failedPayerIds: string[] = [];
    for (const row of rows) {
        if (signal?.aborted || !ports) break;
        try {
            if (await checkVersion({ db, now, row, ports })) subscriptionIds.push(row.payerId);
        } catch (error) {
            failedPayerIds.push(row.payerId);
            // A raw database error carries query parameters: only its class leaves the process.
            logger.error(
                {
                    error: new Error('Agreement stale price decrease check failed'),
                    errorName: (error as Error)?.name,
                    payerSubscriptionId: row.payerId,
                    versionId: row.versionId
                },
                'Agreement stale price decrease check failed; retried next run',
                { capture: true }
            );
        }
    }
    return { subscriptionIds, failedPayerIds };
}
