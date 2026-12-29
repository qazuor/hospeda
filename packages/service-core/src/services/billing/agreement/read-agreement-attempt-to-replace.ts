import type { Clock } from '@repo/billing-verticals-contract';
import type { LiveCommitment } from '@repo/db';
import { actStartInstant, assertFreshForAct, type PaymentProvider } from '@repo/payments';
import {
    commitmentTaken,
    previousAttemptInProgress
} from '../subscription/resolve-live-commitment';
import { resolveAgreementPayerReuse } from './resolve-agreement-payer-reuse';

/** Unlocked provider evidence; the claim must compare its identity again under the payer lock. */
export interface AgreementAttemptToReplace {
    readonly payerId: string;
    readonly providerId: string;
    readonly newestKey: string;
    readonly status: 'PENDING_AUTHORIZATION';
    readonly providerStatus: 'pending' | 'cancelled';
}

/** Reads only a replaceable payer, outside any transaction, without writing or cancelling it. */
export async function readAgreementAttemptToReplace(
    input: { readonly attempt: LiveCommitment | null; readonly payerEmail?: string },
    ports: { readonly provider: PaymentProvider; readonly clock: Clock }
): Promise<AgreementAttemptToReplace | null> {
    const { attempt, payerEmail } = input;
    if (!attempt || !payerEmail) return null;
    const { subscription: payer, idempotencyKey: key, providerLink: link } = attempt;
    if (payer.status !== 'PENDING_AUTHORIZATION') throw previousAttemptInProgress();
    const decision = resolveAgreementPayerReuse({
        payer,
        newestCreateKey: key,
        providerLink: link,
        payerEmail,
        now: ports.clock.now()
    });
    if (decision.kind !== 'REPLACE') return null;
    if (!link || !key) throw previousAttemptInProgress();
    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    actStartInstant({ act });
    const read = await ports.provider.readAuthorization({ authorizationId: link.providerId });
    const { snapshot } = assertFreshForAct({ read, act });
    if (
        snapshot.reference !== payer.id ||
        (snapshot.status !== 'pending' && snapshot.status !== 'cancelled')
    )
        throw commitmentTaken();
    return {
        payerId: payer.id,
        providerId: link.providerId,
        newestKey: key.key,
        status: payer.status,
        providerStatus: snapshot.status
    };
}
