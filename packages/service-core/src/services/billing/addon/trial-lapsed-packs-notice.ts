import type { DrizzleClient } from '@repo/db';
import {
    addonInstances,
    addons,
    addonVersions,
    and,
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutbox,
    emailOutboxModel,
    eq,
    getDb,
    inArray,
    partnerApplicationModel,
    sql,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { z } from 'zod';
import type { BeforeCancelNoticeStatus } from '../subscription/start-subscription.service.js';

const logger = createLogger('trial-lapsed-packs-notice');

/** Outbox template mailed to the owner when their packs are cancelled because the trial lapsed (HOS-3206). */
export const TRIAL_LAPSED_PACKS_TEMPLATE = 'billing.trial-lapsed-packs-cancelled';

/** Why no mail was enqueued, or `ENQUEUED` / `ALREADY_ENQUEUED`. */
export type TrialLapsedPacksNoticeOutcome =
    | 'ENQUEUED'
    | 'ALREADY_ENQUEUED'
    | 'NOTHING_TO_REPORT'
    | 'NO_RECIPIENT';

/** One cancelled pack, as the mail names it. */
export interface TrialLapsedPackPayload {
    readonly addonInstanceId: string;
    readonly addonSlug: string;
    readonly addonName: string;
}

/** Payload of the owner mail; the copy is resolved at render time in the owner's locale. */
export interface TrialLapsedPacksPayload {
    readonly locale: 'es' | 'en' | 'pt';
    readonly vertical: string;
    readonly packs: readonly TrialLapsedPackPayload[];
}

const inputSchema = z.strictObject({
    tx: z.custom<DrizzleClient>((value) => typeof value === 'object' && value !== null),
    ownerId: z.uuid(),
    vertical: z.string().min(1),
    instanceIds: z.array(z.uuid())
});

/**
 * HOS-3206: when the trial of an owner lapses with no plan and their packs are cancelled, the
 * owner is told which packs ended and that nothing is refunded. Runs inside the cancellation
 * transaction, so the mail commits only with the cancellation.
 *
 * - The recipient is the account that owns the instances, never a payer's declared email.
 * - The locale is the owner account's, read the way the other localized billing mails read it.
 * - The dedup key is `(owner, template, first cancelled instance id)`: the same cancellation
 *   converges on one row even if the act is replayed, while a later lapse of a re-opened trial
 *   (different instances) is told again.
 *
 * @param input.tx - The cancellation transaction
 * @param input.ownerId - The pack owner
 * @param input.vertical - The vertical whose trial lapsed
 * @param input.instanceIds - The instances the act cancelled
 * @returns What happened; a missing recipient is logged and skipped, never thrown
 */
export async function enqueueTrialLapsedPacksNotice(input: {
    readonly tx: DrizzleClient;
    readonly ownerId: string;
    readonly vertical: string;
    readonly instanceIds: readonly string[];
}): Promise<{ readonly outcome: TrialLapsedPacksNoticeOutcome }> {
    const { tx, ownerId, vertical, instanceIds } = inputSchema.parse(input);
    const first = [...instanceIds].sort()[0];
    if (first === undefined) return { outcome: 'NOTHING_TO_REPORT' };
    const [owner] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, ownerId))
        .limit(1);
    if (!owner?.email) {
        logger.warn({ ownerId }, 'No account email for the trial-lapsed packs notice');
        return { outcome: 'NO_RECIPIENT' };
    }
    const rows = await tx
        .select({
            addonInstanceId: addonInstances.id,
            addonSlug: addons.slug,
            addonName: addons.name
        })
        .from(addonInstances)
        .innerJoin(addonVersions, eq(addonVersions.id, addonInstances.addonVersionId))
        .innerJoin(addons, eq(addons.id, addonVersions.addonId))
        .where(inArray(addonInstances.id, [...instanceIds]));
    const locale = await partnerApplicationModel.readAccountLocaleByEmail({
        tx,
        email: owner.email
    });
    const payload: TrialLapsedPacksPayload = {
        locale,
        vertical,
        packs: rows.map((row) => ({ ...row }))
    };
    const result = await emailOutboxModel.enqueue(
        {
            recipientUserId: ownerId,
            recipientEmail: owner.email,
            template: TRIAL_LAPSED_PACKS_TEMPLATE,
            payload: { ...payload },
            dedupKey: buildEmailDedupKey({
                recipient: ownerId,
                template: TRIAL_LAPSED_PACKS_TEMPLATE,
                occurrence: buildEventOccurrence({ eventId: first })
            })
        },
        tx
    );
    return { outcome: result.enqueued ? 'ENQUEUED' : 'ALREADY_ENQUEUED' };
}

/**
 * S3 (HOS-3206): the localized trial-lapse mail REPLACES the generic, Spanish-only
 * `ADDON_CANCELLED` notice that precedes the provider call. When the add-on instance owning this
 * complement was cancelled by a trial lapse, this answers the delivery state of that mail so the
 * provider call is gated on the mail the owner actually gets (SENT proceeds; NOT_YET_SENT keeps
 * the call pending, exactly like the generic notice). It enqueues nothing.
 *
 * @param input.complementSubscriptionId - The complement whose authorization is about to be cancelled
 * @returns The notice status and its age, or `null` when no trial-lapse mail covers this complement
 */
export async function readTrialLapseNoticeForComplement(input: {
    readonly complementSubscriptionId: string;
}): Promise<{
    readonly status: BeforeCancelNoticeStatus;
    /** Milliseconds since the mail row last changed, by the database clock. */
    readonly settledAgeMs: number;
} | null> {
    const db = getDb();
    const [instance] = await db
        .select({ id: addonInstances.id, ownerId: addonInstances.ownerId })
        .from(addonInstances)
        .where(eq(addonInstances.complementSubscriptionId, input.complementSubscriptionId))
        .limit(1);
    if (!instance) return null;
    const [row] = await db
        .select({
            status: emailOutbox.status,
            lastError: emailOutbox.lastError,
            ageMs: sql<number>`extract(epoch from (now() - ${emailOutbox.updatedAt})) * 1000`
        })
        .from(emailOutbox)
        .where(
            and(
                eq(emailOutbox.template, TRIAL_LAPSED_PACKS_TEMPLATE),
                eq(emailOutbox.recipientUserId, instance.ownerId),
                sql`${emailOutbox.payload} @> ${JSON.stringify({ packs: [{ addonInstanceId: instance.id }] })}::jsonb`
            )
        )
        .limit(1);
    if (!row) return null;
    const settledAgeMs = Math.max(0, Math.round(Number(row.ageMs)));
    if (row.status === 'sent') return { status: 'SENT', settledAgeMs };
    if (row.status === 'failed')
        return {
            status:
                row.lastError === 'undeliverable:hard_bounce' ||
                row.lastError === 'suppressed:account_deleted'
                    ? 'NO_RECIPIENT'
                    : 'DELIVERY_EXHAUSTED',
            settledAgeMs
        };
    return { status: 'NOT_YET_SENT', settledAgeMs };
}
