import {
    agreementModel,
    type agreements,
    type agreementVersions,
    billingDeadlineVersions,
    createManualAgreementPendingAuthorization,
    type DrizzleClient,
    desc
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils/postgres-error-cause';
import { enqueueManualInstallmentOpenedNotice } from '../subscription/manual-installment-opened-notice';
import { openManualInstallmentInTx } from '../subscription/manual-installment-opening';
import { enqueueManualInstallmentUnpaidNotice } from '../subscription/manual-installment-unpaid-notice';
import { previousAttemptInProgress } from '../subscription/resolve-live-commitment';
import { lockAgreementScope } from './agreement-scope-lock.ts';
import { lockCustomerRow } from './lock-customer-row.ts';

const DAY_MS = 86_400_000;

/** One line of the offered version: the vertical and the private plan version that covers it. */
export interface ManualAgreementLine {
    readonly vertical: string;
    readonly planVersionId: string;
}

type OfferedAgreement = Pick<typeof agreements.$inferSelect, 'id' | 'customerUserId'>;
type OfferedVersion = Pick<typeof agreementVersions.$inferSelect, 'id'>;

/** What the MANUAL offer created besides the agreement and its version. */
export interface IssuedManualAgreementPayer {
    readonly payerSubscriptionId: string;
    readonly childSubscriptionIds: readonly string[];
    readonly manualPaymentId: string;
    readonly periodStart: Date;
    /** Exclusive end of the window to pay the first installment. */
    readonly authorizationWindowEndsAt: Date;
}

function failure(reason: string, message: string): ServiceError {
    return new ServiceError(ServiceErrorCode.INTERNAL_ERROR, message, undefined, reason);
}

/**
 * A raw query error carries its bound parameters, the recipient of a mail among them: only the
 * two known races are named, and of any other database error only the SQLSTATE travels on.
 */
function mapIssueError(error: unknown): never {
    const cause = extractPostgresErrorCause(error);
    if (cause?.code === '23505') {
        if (cause.constraint === 'uq_subscription_commitment_origin')
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                undefined,
                'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
            );
        if (cause.constraint === 'uq_subscription_live_payer_per_version')
            throw previousAttemptInProgress();
    }
    if (cause || (error instanceof Error && 'params' in error))
        throw failure(
            'AGREEMENT_ISSUE_WRITE_FAILED',
            `Manual agreement payer query failed (sqlstate: ${cause?.code ?? 'unknown'})`
        );
    throw error;
}

/** Whether the caller's lines are exactly the stored lines of the version. */
function sameLines(
    given: readonly ManualAgreementLine[],
    stored: readonly ManualAgreementLine[]
): boolean {
    const keys = (lines: readonly ManualAgreementLine[]) =>
        lines
            .map((line) => `${line.vertical}:${line.planVersionId}`)
            .sort()
            .join();
    return given.length === stored.length && keys(given) === keys(stored);
}

async function issue(input: {
    readonly tx: DrizzleClient;
    readonly agreement: OfferedAgreement;
    readonly version: OfferedVersion;
    readonly lines: readonly ManualAgreementLine[];
    readonly now: Date;
}): Promise<IssuedManualAgreementPayer> {
    const { tx, agreement, version, lines, now } = input;
    await lockCustomerRow({ tx, userId: agreement.customerUserId });
    await lockAgreementScope({ tx, agreementId: agreement.id });
    const offer = await agreementModel.findVersionWithLines({ versionId: version.id, tx });
    if (
        !offer ||
        offer.agreement.id !== agreement.id ||
        offer.agreement.customerUserId !== agreement.customerUserId ||
        offer.agreement.status !== 'OFFERED' ||
        offer.version.status !== 'OFFERED' ||
        offer.version.changeKind !== 'INITIAL' ||
        offer.version.paymentMethod !== 'MANUAL' ||
        !sameLines(lines, offer.lines)
    )
        throw failure(
            'AGREEMENT_ISSUE_PRECONDITION',
            'A manual agreement payer needs its own offered MANUAL version and lines'
        );
    const [deadlines] = await tx
        .select()
        .from(billingDeadlineVersions)
        .orderBy(desc(billingDeadlineVersions.version))
        .limit(1);
    if (!deadlines)
        throw new ServiceError(ServiceErrorCode.CONFIGURATION_ERROR, 'Billing deadlines missing');
    const windowEndsAt = new Date(now.getTime() + deadlines.values['10'].manualDays * DAY_MS);
    const { payer, children } = await createManualAgreementPendingAuthorization({
        userId: agreement.customerUserId,
        agreementVersionId: version.id,
        lines,
        authorizationWindowDeadlineVersion: deadlines.version,
        authorizationWindowEndsAt: windowEndsAt,
        tx
    });
    const { manualPayment } = await openManualInstallmentInTx({
        tx,
        subscriptionId: payer.id,
        periodStart: now
    });
    await enqueueManualInstallmentUnpaidNotice({
        tx,
        manualPaymentId: manualPayment.id,
        subscriptionId: payer.id,
        agreementDueAt: windowEndsAt,
        periodStart: now,
        openedAt: now,
        firstInstallment: true
    });
    await enqueueManualInstallmentOpenedNotice({
        tx,
        subscription: payer,
        manualPaymentId: manualPayment.id,
        periodStart: now,
        dueAt: windowEndsAt,
        firstInstallment: true
    });
    return {
        payerSubscriptionId: payer.id,
        childSubscriptionIds: children.map((child) => child.id),
        manualPaymentId: manualPayment.id,
        periodStart: now,
        authorizationWindowEndsAt: windowEndsAt
    };
}

/**
 * Issues the payer of a MANUAL agreement offer (HOS-3394, D28): the `ACUERDO` payer, its
 * children, the first installment and the staff and customer mails, all in the caller's
 * transaction. It calls no provider, takes no idempotency key and ignores the paid-signups
 * freeze (D36).
 *
 * The caller must already have written the `OFFERED` agreement, version and lines, and should
 * hold the customer's `users` row and the agreement scope. It takes both again itself, in the
 * global order, so a caller that forgot one still serialises here; then it refuses anything but
 * the offered `INITIAL` MANUAL version of that customer with exactly those lines. Its writes sit
 * in a savepoint (a transaction when `tx` is a plain connection), so they never land by halves.
 *
 * @param input.tx - The offer's transaction
 * @param input.agreement - The offered agreement and its customer
 * @param input.version - The offered version
 * @param input.lines - The lines of that version
 * @param input.now - The offer's instant: start of the period and of the window to pay
 * @returns The created ids and the window
 * @throws {ServiceError} 409 `AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION` when a line vertical is
 *   already committed; 409 `PREVIOUS_ATTEMPT_IN_PROGRESS` when the version already has a payer;
 *   `INTERNAL_ERROR` without customer data for anything else. The caller must let it roll back
 */
export async function issueManualAgreementPayer(input: {
    readonly tx: DrizzleClient;
    readonly agreement: OfferedAgreement;
    readonly version: OfferedVersion;
    readonly lines: readonly ManualAgreementLine[];
    readonly now: Date;
}): Promise<IssuedManualAgreementPayer> {
    try {
        return await input.tx.transaction((tx) => issue({ ...input, tx }));
    } catch (error) {
        return mapIssueError(error);
    }
}
