import type { ChildColumns, SubscriptionStatus } from './payer-transition.ts';

/** Minimal immutable state needed to compare a payer and a child. */
export type AgreementSubscriptionState = {
    readonly status: SubscriptionStatus;
    readonly serviceEndsAt: Date | null;
    readonly graceStartedAt: Date | null;
    readonly graceEndsAt: Date | null;
};

/** Explicit unsupported result keeps PAUSED repair decisions with the caller. */
export type PayerStatusMapping =
    | { readonly supported: false; readonly reason: 'AGREEMENT_PAYER_STATE_UNSUPPORTED' }
    | {
          readonly supported: true;
          readonly status: SubscriptionStatus;
          readonly columns: ChildColumns;
      };

/** Identify terminal states without interpreting coverage or wall-clock time. */
export function isTerminalAgreementStatus(status: SubscriptionStatus): boolean {
    return status === 'CANCELLED' || status === 'ABANDONED' || status === 'CHARGE_DECLINED';
}

/** Map the status and only the columns the consistency check compares (M3). */
export function mapPayerStatus(payer: AgreementSubscriptionState): PayerStatusMapping {
    const status = payer.status;
    switch (status) {
        case 'PAUSED':
            return { supported: false, reason: 'AGREEMENT_PAYER_STATE_UNSUPPORTED' };
        case 'GRACE_PERIOD':
            return {
                supported: true,
                status,
                columns: { graceStartedAt: payer.graceStartedAt, graceEndsAt: payer.graceEndsAt }
            };
        case 'CANCEL_SCHEDULED':
            return { supported: true, status, columns: { serviceEndsAt: payer.serviceEndsAt } };
        case 'PENDING_AUTHORIZATION':
        case 'ACTIVE':
        case 'SUSPENDED':
        case 'CANCELLED':
        case 'ABANDONED':
        case 'CHARGE_DECLINED':
            return { supported: true, status, columns: {} };
        default: {
            const exhaustive: never = status;
            throw new Error(`Unsupported payer status: ${exhaustive}`);
        }
    }
}

/** Terminal children agree with any terminal payer; otherwise compare owned columns. */
export function childDisagrees({
    payer,
    child
}: {
    readonly payer: AgreementSubscriptionState;
    readonly child: AgreementSubscriptionState;
}): boolean {
    if (isTerminalAgreementStatus(payer.status)) return !isTerminalAgreementStatus(child.status);
    const expected = mapPayerStatus(payer);
    if (!expected.supported || child.status !== expected.status) return true;
    return (Object.keys(expected.columns) as (keyof ChildColumns)[]).some(
        (key) => expected.columns[key]?.getTime() !== child[key]?.getTime()
    );
}

/** M5 repair target: ABANDONED is legal only after PENDING_AUTHORIZATION. */
export function terminalTargetFor(
    payer: Pick<AgreementSubscriptionState, 'status'>,
    child: Pick<AgreementSubscriptionState, 'status'>
): SubscriptionStatus {
    if (!isTerminalAgreementStatus(payer.status)) throw new Error('Terminal payer required');
    return payer.status === 'ABANDONED' && child.status !== 'PENDING_AUTHORIZATION'
        ? 'CANCELLED'
        : payer.status;
}

/**
 * When a child that is being closed stopped covering: a scheduled end that already arrived counts
 * from its date, as for any other subscription (S12), and everything else from the write.
 */
export function coverageLostAt({
    child,
    now
}: {
    readonly child: { readonly status: string; readonly serviceEndsAt: Date | null };
    readonly now: Date;
}): Date {
    const { status, serviceEndsAt } = child;
    return status === 'CANCEL_SCHEDULED' && serviceEndsAt && serviceEndsAt < now
        ? serviceEndsAt
        : now;
}
