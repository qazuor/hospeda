import {
    type ClaimedIntegrationDelivery,
    type IntegrationClientModel,
    type IntegrationDeliveryModel,
    type IntegrationEventModel,
    integrationClientModel,
    integrationDeliveryModel,
    integrationEventModel,
    type SelectIntegrationClient,
    type SelectIntegrationEvent
} from '@repo/db';
import type { IntegrationClientVault } from './integration-client.service';
import {
    buildIntegrationSignatureHeader,
    decideIntegrationDeliveryOutcome,
    type IntegrationSendResult
} from './integration-delivery-policy';
import { toIntegrationEventEnvelope } from './integration-event-envelope';
import {
    INTEGRATION_DELIVERY_BATCH_SIZE,
    INTEGRATION_DELIVERY_CONCURRENCY,
    INTEGRATION_DELIVERY_LEASE_MS,
    INTEGRATION_DELIVERY_TIMEOUT_MS
} from './integration-relay.constants';
import {
    createIntegrationWebhookSender,
    type IntegrationWebhookSender
} from './integration-webhook-sender';
import {
    type IntegrationHostResolver,
    validateIntegrationWebhookUrl
} from './integration-webhook-url';

/** Input of {@link deliverIntegrationEvents}. */
export interface DeliverIntegrationEventsInput {
    /** The clock every attempt instant, timestamp and backoff is read from. */
    readonly clock: { readonly now: () => Date };
    /** Decrypts the stored signing secrets. */
    readonly vault: Pick<IntegrationClientVault, 'decryptSecret'>;
    /** `NODE_ENV`: in production every webhook host is re-checked before sending. */
    readonly nodeEnv: string;
    /**
     * The HTTP sender. Defaults to {@link createIntegrationWebhookSender}, which in
     * production refuses, at connection time, any address that is not public.
     */
    readonly send?: IntegrationWebhookSender;
    readonly resolveHost?: IntegrationHostResolver;
    readonly batchSize?: number;
    readonly concurrency?: number;
    readonly leaseMs?: number;
    readonly timeoutMs?: number;
    /** Stops sending new attempts once aborted; claimed rows not sent are released. */
    readonly signal?: AbortSignal;
    /** Stops sending new attempts once passed. */
    readonly deadlineAt?: Date;
    readonly clientModel?: IntegrationClientModel;
    readonly deliveryModel?: IntegrationDeliveryModel;
    readonly eventModel?: IntegrationEventModel;
}

/** Result of {@link deliverIntegrationEvents}. */
export interface DeliverIntegrationEventsResult {
    readonly claimed: number;
    readonly delivered: number;
    /** Failed attempts that will be retried. */
    readonly failed: number;
    /** Deliveries that ran out of their 7-day window. */
    readonly dead: number;
    /** Claimed rows released unsent (deadline, abort, or a secret that could not be read). */
    readonly released: number;
    /** Clients whose signing secret could not be decrypted (ids only). */
    readonly unsignableClientIds: readonly string[];
    /** Attempt outcomes as `[class, count]` for the run log, e.g. `http_503`. */
    readonly errorClasses: Readonly<Record<string, number>>;
}

/** What a client needs for every attempt of a run: its URL and its secrets. */
interface PreparedClient {
    readonly client: SelectIntegrationClient;
    /** Current secret first; the previous one while its grace period runs. */
    readonly secrets: readonly string[];
    /** Set when the host failed the production re-check: every attempt fails with it. */
    readonly blockedReason: string | null;
}

function shouldStop(input: DeliverIntegrationEventsInput): boolean {
    if (input.signal?.aborted) return true;
    return (
        input.deadlineAt !== undefined && input.clock.now().getTime() >= input.deadlineAt.getTime()
    );
}

/**
 * Decrypts a client's secrets and pre-checks its host (a cheap early refusal; the
 * binding check is the sender's guarded lookup at connection time). Null when a
 * secret cannot be read.
 */
async function prepareClient(input: {
    readonly client: SelectIntegrationClient;
    readonly run: DeliverIntegrationEventsInput;
    readonly now: Date;
}): Promise<PreparedClient | null> {
    const { client, run, now } = input;
    let secrets: string[];
    try {
        secrets = [run.vault.decryptSecret(client.signingSecretEnc)];
        if (
            client.previousSigningSecretEnc &&
            client.previousSigningSecretExpiresAt &&
            client.previousSigningSecretExpiresAt.getTime() > now.getTime()
        ) {
            secrets.push(run.vault.decryptSecret(client.previousSigningSecretEnc));
        }
    } catch {
        return null;
    }
    let blockedReason: string | null = null;
    if (run.nodeEnv === 'production' && client.webhookUrl) {
        const check = await validateIntegrationWebhookUrl({
            url: client.webhookUrl,
            nodeEnv: run.nodeEnv,
            ...(run.resolveHost ? { resolveHost: run.resolveHost } : {})
        });
        if (!check.ok) blockedReason = `blocked_${check.reason.toLowerCase()}`;
    }
    return { client, secrets, blockedReason };
}

const senders = new Map<boolean, IntegrationWebhookSender>();

/** The default sender: the public-address rule binds the connection in production. */
function defaultSender(input: { readonly nodeEnv: string }): IntegrationWebhookSender {
    const blockNonPublic = input.nodeEnv === 'production';
    const cached = senders.get(blockNonPublic);
    if (cached) return cached;
    const sender = createIntegrationWebhookSender({ blockNonPublic });
    senders.set(blockNonPublic, sender);
    return sender;
}

/** Sends one attempt: fresh timestamp, fresh signature(s), contract headers. */
async function attempt(input: {
    readonly delivery: ClaimedIntegrationDelivery;
    readonly event: SelectIntegrationEvent;
    readonly prepared: PreparedClient;
    readonly run: DeliverIntegrationEventsInput;
}): Promise<IntegrationSendResult> {
    const { delivery, event, prepared, run } = input;
    if (prepared.blockedReason !== null || prepared.client.webhookUrl === null) {
        return { kind: 'error', errorClass: prepared.blockedReason ?? 'no_webhook_url' };
    }
    const body = JSON.stringify(toIntegrationEventEnvelope({ event }));
    // Each attempt is signed again with its own timestamp (contract v1).
    const timestamp = Math.floor(run.clock.now().getTime() / 1000);
    return (run.send ?? defaultSender({ nodeEnv: run.nodeEnv }))({
        url: prepared.client.webhookUrl,
        body,
        timeoutMs: run.timeoutMs ?? INTEGRATION_DELIVERY_TIMEOUT_MS,
        headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Hospeda-Integrations/1',
            'X-Hospeda-Event-Id': event.id,
            'X-Hospeda-Event-Type': event.type,
            'X-Hospeda-Delivery-Id': delivery.id,
            'X-Hospeda-Timestamp': String(timestamp),
            'X-Hospeda-Signature': buildIntegrationSignatureHeader({
                secrets: prepared.secrets,
                timestamp,
                body
            })
        }
    });
}

/**
 * The relay's delivery step (HOS-2780 spec 7.6).
 *
 * Claims up to `batchSize` due deliveries (`FOR UPDATE SKIP LOCKED` plus a lease;
 * expired leases are recovered by the claim itself), then sends them
 * `concurrency` at a time. Every attempt carries the contract headers and its own
 * timestamp and signature, double-signed during a secret rotation. Its outcome is
 * written at once: 2xx `delivered`; anything else `failed` with the next attempt
 * after the backoff, or `dead` past 7 days from the first attempt. `last_error` is a
 * class (`http_503`, `timeout`, ...), never a response body.
 *
 * Once `signal` aborts or `deadlineAt` passes, no new attempt starts and the claimed
 * rows not attempted are released for the next run. A client whose secret cannot be
 * decrypted has its rows released untouched (no attempt is burnt) and is reported.
 *
 * @param input - The clock, the vault, the environment and optional sender, limits and models.
 * @returns Counts of the run.
 */
export async function deliverIntegrationEvents(
    input: DeliverIntegrationEventsInput
): Promise<DeliverIntegrationEventsResult> {
    const deliveryModel = input.deliveryModel ?? integrationDeliveryModel;
    const now = input.clock.now();
    const claimed = await deliveryModel.claimDue({
        now,
        leaseUntil: new Date(now.getTime() + (input.leaseMs ?? INTEGRATION_DELIVERY_LEASE_MS)),
        limit: input.batchSize ?? INTEGRATION_DELIVERY_BATCH_SIZE
    });
    const counts = { delivered: 0, failed: 0, dead: 0 };
    const errorClasses: Record<string, number> = {};
    if (claimed.length === 0) {
        return { claimed: 0, ...counts, released: 0, unsignableClientIds: [], errorClasses };
    }

    const events = new Map(
        (
            await (input.eventModel ?? integrationEventModel).findByIds({
                ids: [...new Set(claimed.map((delivery) => delivery.eventId))]
            })
        ).map((event) => [event.id, event])
    );
    const prepared = new Map<string, PreparedClient | null>();
    for (const client of await (input.clientModel ?? integrationClientModel).listLive()) {
        if (claimed.some((delivery) => delivery.clientId === client.id)) {
            prepared.set(client.id, await prepareClient({ client, run: input, now }));
        }
    }

    const release: string[] = [];
    const sendable: ClaimedIntegrationDelivery[] = [];
    for (const delivery of claimed) {
        if (prepared.get(delivery.clientId) && events.has(delivery.eventId))
            sendable.push(delivery);
        else release.push(delivery.id);
    }

    const concurrency = Math.max(1, input.concurrency ?? INTEGRATION_DELIVERY_CONCURRENCY);
    for (let start = 0; start < sendable.length; start += concurrency) {
        if (shouldStop(input)) {
            release.push(...sendable.slice(start).map((delivery) => delivery.id));
            break;
        }
        await Promise.all(
            sendable.slice(start, start + concurrency).map(async (delivery) => {
                const client = prepared.get(delivery.clientId);
                const event = events.get(delivery.eventId);
                if (!client || !event) return;
                const result = await attempt({ delivery, event, prepared: client, run: input });
                const attemptedAt = input.clock.now();
                const outcome = decideIntegrationDeliveryOutcome({
                    result,
                    attemptsBefore: delivery.attempts,
                    firstAttemptAt: delivery.firstAttemptAt,
                    now: attemptedAt
                });
                await deliveryModel.recordAttempt({ id: delivery.id, outcome, now: attemptedAt });
                counts[outcome.status] += 1;
                if (outcome.lastError) {
                    errorClasses[outcome.lastError] = (errorClasses[outcome.lastError] ?? 0) + 1;
                }
            })
        );
    }
    await deliveryModel.releaseLeases({ ids: release });

    return {
        claimed: claimed.length,
        ...counts,
        released: release.length,
        unsignableClientIds: [...prepared.entries()]
            .filter(([, client]) => client === null)
            .map(([id]) => id),
        errorClasses
    };
}
