/**
 * The creations sweep's second population (HOS-4546, AC-19.8): agreement payers already abandoned
 * with a creation of unknown outcome. It finds what Mercado Pago holds under their reference,
 * links and cancels it, and only then marks the creations settled, which is what lets the
 * agreement's closure finish. A failed search or cancellation leaves the row for the next run.
 *
 * @module services/billing/reconciliation/creations/settle-abandoned-agreement-creations
 */
import { randomUUID } from 'node:crypto';
import type { Clock } from '@repo/billing-verticals-contract';
import {
    type DrizzleClient,
    eq,
    getDb,
    idempotencyKeys,
    inArray,
    providerLinks,
    reconciliationInventoryModel,
    sql
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct, type PaymentProvider } from '@repo/payments';
import {
    readUnresolvedAgreementCreations,
    type UnresolvedAgreementCreation
} from '../../agreement/unresolved-agreement-creations.js';
import { createProviderLinkCancellationSeen } from '../../subscription/provider-link-cancellation-seen.js';
import { cancelOurAuthorization } from '../cancel-our-authorization.js';
import { recordProviderCancellationDecided } from '../provider-cancellation-decision.js';
import {
    creationLookupEmails,
    type SearchesByEmail,
    searchCreationCandidates
} from './creation-lookup.js';

const PROVIDER = 'MERCADO_PAGO' as const;
const logger = createLogger('billing-creations-sweep');

/** What one pass settled and what it could not. */
export interface SettleAbandonedCreationsResult {
    readonly settled: number;
    readonly failures: readonly { subscriptionId: string; message: string }[];
}

interface Ports {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
}

/** A fresh read of one preapproval, by id. */
async function readById(authorizationId: string, ports: Ports) {
    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    actStartInstant({ act });
    const read = await ports.provider.readAuthorization({ authorizationId });
    return { read, act };
}

/** Links the found preapproval to the abandoned row when it has none, so it is never lost. */
async function linkFound(input: {
    readonly subscriptionId: string;
    readonly authorizationId: string;
    readonly now: Date;
}): Promise<void> {
    const { subscriptionId, authorizationId, now } = input;
    await getDb().transaction(async (tx) => {
        const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
            subscriptionId,
            tx
        });
        if (locked?.subscription.status !== 'ABANDONED' || locked.providerLink) return;
        await reconciliationInventoryModel.insertProviderLink({
            subscriptionId,
            provider: PROVIDER,
            providerId: authorizationId,
            tx
        });
        await decideCancellation({ subscriptionId, now, tx });
    });
}

/**
 * Puts the row in the population the cancellation retry reads (AC:B11:6). The row is already
 * `ABANDONED` (S3), so the decision carries no state change.
 */
async function decideCancellation(input: {
    readonly subscriptionId: string;
    readonly now: Date;
    readonly tx: DrizzleClient;
}): Promise<void> {
    await recordProviderCancellationDecided({
        tx: input.tx,
        subscriptionId: input.subscriptionId,
        transition: 'S40',
        decidedAt: input.now,
        actor: { type: 'job' },
        correlationId: randomUUID()
    });
}

/**
 * Closes the lookup of one row. With nothing found and nothing linked it still records the
 * decision to cancel, so a preapproval authorized later is cancelled when its notice links it
 * (within the retry window; past it the team gets a mark). The stored answer of each creation
 * (rejection, lookup email) is kept and only flagged as settled.
 */
async function recordSettled(input: {
    readonly row: UnresolvedAgreementCreation;
    readonly foundNothing: boolean;
    readonly now: Date;
}): Promise<void> {
    const { row, foundNothing, now } = input;
    const { subscriptionId } = row;
    await getDb().transaction(async (tx) => {
        await reconciliationInventoryModel.lockSubscriptionForLink({ subscriptionId, tx });
        if (foundNothing) await decideCancellation({ subscriptionId, now, tx });
        else
            await createProviderLinkCancellationSeen({ db: tx }).annotateCancellationSeen({
                subscriptionId,
                seenAt: now
            });
        await tx
            .update(idempotencyKeys)
            .set({
                result: sql`coalesce(${idempotencyKeys.result}, '{}'::jsonb) || '{"settledBySweep": true}'::jsonb`,
                completedAt: now
            })
            .where(inArray(idempotencyKeys.key, [...row.unresolvedKeys]));
    });
}

/** Cancels one candidate; `false` while it is not confirmed cancelled. */
async function cancelFound(
    input: { readonly row: UnresolvedAgreementCreation; readonly authorizationId: string },
    ports: Ports
): Promise<boolean> {
    const { row, authorizationId } = input;
    const { subscriptionId, userId } = row;
    const { read, act } = await readById(authorizationId, ports);
    const { snapshot } = assertFreshForAct({ read, act });
    // A search hit is only a candidate (G17): the read by id decides whose it is.
    if (snapshot.reference !== subscriptionId) return false;
    if (snapshot.status !== 'cancelled')
        await linkFound({ subscriptionId, authorizationId, now: ports.clock.now() });
    const { outcome } = await cancelOurAuthorization(
        {
            subscriptionId,
            userId,
            authorizationId,
            kind: 'ATTEMPT_CANCELLED',
            prior: { read, act }
        },
        ports
    );
    return outcome === 'CONFIRMED' || outcome === 'ALREADY_CANCELLED';
}

/** Settles one row; `false` when something is still not confirmed. */
async function settleOne(
    input: { readonly row: UnresolvedAgreementCreation; readonly searches: SearchesByEmail },
    ports: Ports
): Promise<boolean> {
    const { row, searches } = input;
    const { subscriptionId } = row;
    const found = await searchCreationCandidates({
        emails: await creationLookupEmails({
            subscriptionId,
            declaredPayerEmail: row.payerEmail
        }),
        searches,
        provider: ports.provider
    });
    const [link] = await getDb()
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, subscriptionId));
    const candidates = new Set(
        found.authorizations
            .filter((hit) => hit.reference === subscriptionId && hit.status !== 'cancelled')
            .map((hit) => hit.authorizationId)
    );
    if (link && !link.cancelledSeenAt) candidates.add(link.providerId);
    let confirmed = true;
    for (const authorizationId of candidates)
        confirmed = (await cancelFound({ row, authorizationId }, ports)) && confirmed;
    // A partial answer is never proof that nothing else exists.
    if (found.failures.length > 0) throw found.failures[0];
    if (!confirmed) return false;
    await recordSettled({
        row,
        foundNothing: candidates.size === 0 && !link,
        now: ports.clock.now()
    });
    return true;
}

/**
 * Settles the abandoned agreement attempts old enough for the provider's search to show them.
 *
 * @param input.minAgeMs - The age at which the sweep reads an empty search as "nothing there"
 * @param input.searches - This run's shared searches
 * @param input.signal - The job's budget
 */
export async function settleAbandonedAgreementCreations(
    input: {
        readonly minAgeMs: number;
        readonly searches: SearchesByEmail;
        readonly signal?: AbortSignal;
    },
    ports: Ports
): Promise<SettleAbandonedCreationsResult> {
    let settled = 0;
    const failures: { subscriptionId: string; message: string }[] = [];
    for (const row of await readUnresolvedAgreementCreations({ tx: getDb() })) {
        if (input.signal?.aborted) break;
        const age = ports.clock.now().getTime() - row.newestKeyCreatedAt.getTime();
        if (age < input.minAgeMs) continue;
        const { subscriptionId } = row;
        try {
            if (await settleOne({ row, searches: input.searches }, ports)) settled++;
        } catch (error) {
            const message = error instanceof Error ? error.name : typeof error;
            failures.push({ subscriptionId, message });
            logger.error(
                { subscriptionId, error: message },
                'Abandoned agreement creation could not be settled',
                { capture: true }
            );
        }
    }
    return { settled, failures };
}
