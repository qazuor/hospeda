import {
    type SelectSubscription,
    subscriptions
} from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * S1 of a MANUAL commercial agreement (HOS-3394): the `ACUERDO` payer and one `AGREEMENT` child
 * per line, all `PENDING_AUTHORIZATION`. The payer has no vertical, plan, billing option, provider
 * or declared email, and only it carries the authorization window.
 *
 * @param input.tx - The offer's transaction
 * @returns The payer and its children, in line order
 */
export async function createManualAgreementPendingAuthorization(input: {
    readonly userId: string;
    readonly agreementVersionId: string;
    readonly lines: readonly { readonly vertical: string; readonly planVersionId: string }[];
    readonly authorizationWindowDeadlineVersion: number;
    readonly authorizationWindowEndsAt: Date;
    readonly tx: DrizzleClient;
}): Promise<{
    readonly payer: SelectSubscription;
    readonly children: readonly SelectSubscription[];
}> {
    const [payer] = await input.tx
        .insert(subscriptions)
        .values({
            userId: input.userId,
            class: 'ACUERDO',
            paymentMethod: 'MANUAL',
            status: 'PENDING_AUTHORIZATION',
            agreementVersionId: input.agreementVersionId,
            authorizationWindowDeadlineVersion: input.authorizationWindowDeadlineVersion,
            authorizationWindowEndsAt: input.authorizationWindowEndsAt
        })
        .returning();
    if (!payer) throw new Error('Agreement payer insert returned no row');
    const children: SelectSubscription[] = [];
    for (const line of input.lines) {
        const [child] = await input.tx
            .insert(subscriptions)
            .values({
                userId: input.userId,
                class: 'PRINCIPAL',
                paymentMethod: 'AGREEMENT',
                status: 'PENDING_AUTHORIZATION',
                payerSubscriptionId: payer.id,
                vertical: line.vertical,
                planVersionId: line.planVersionId
            })
            .returning();
        if (!child) throw new Error('Agreement child insert returned no row');
        children.push(child);
    }
    return { payer, children };
}
