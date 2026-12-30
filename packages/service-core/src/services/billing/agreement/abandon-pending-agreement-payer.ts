import { type DrizzleClient, subscriptionModel } from '@repo/db';
import {
    type PayerPropagationResult,
    propagatePayerTransition
} from './propagate-payer-transition.ts';

/**
 * Abandons a pending agreement payer and its children (S43) in the caller's transaction. It
 * never ends the agreement (no AG4), so it takes no agreement lock: only the payer, its open
 * manual installment and its children. The caller records why, and calls the provider only after
 * its commit.
 *
 * @param input.tx - The caller's transaction
 * @param input.payer - The `ACUERDO` row, already locked by the caller
 * @param input.onMismatch - `MARK`, or `FORCE` for a terminal staff act
 * @param input.actorId - The staff member, required by `FORCE`
 * @param input.now - The act's instant
 * @returns What the propagation did to the children
 * @throws When the row is no longer a pending payer: the whole transaction must roll back
 */
export async function abandonPendingAgreementPayer(input: {
    readonly tx: DrizzleClient;
    readonly payer: { readonly id: string };
    readonly onMismatch: 'MARK' | 'FORCE';
    readonly actorId?: string;
    readonly now: Date;
}): Promise<PayerPropagationResult> {
    const { tx, payer, now } = input;
    const { wrote } = await subscriptionModel.abandonPendingAgreementPayer({
        subscriptionId: payer.id,
        now,
        tx
    });
    if (!wrote) throw new Error('Agreement payer is no longer pending');
    return propagatePayerTransition({
        tx,
        payerSubscriptionId: payer.id,
        payerPreviousStatus: 'PENDING_AUTHORIZATION',
        transition: { kind: 'ABANDONED' },
        now,
        onMismatch: input.onMismatch,
        actorId: input.actorId
    });
}
