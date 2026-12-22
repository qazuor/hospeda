import type { DrizzleClient } from '@repo/db';
import {
    addonInstances,
    addons,
    addonVersions,
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    eq,
    inArray,
    partnerApplicationModel,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { z } from 'zod';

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
