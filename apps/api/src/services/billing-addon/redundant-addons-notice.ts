/**
 * The owner mail about add-on packs that stopped helping them (HOS-3205).
 *
 * Triggered after a plan change (coverage listener) or a rubro change (listing
 * routes). It only warns: it never cancels or alters a charge (AC-4).
 *
 * The dedup key carries the exact set of redundant packs and their reasons, so
 * the many coverage events of a subscription (every renewal) send the same list
 * once, and a new list (another pack turning redundant) is mailed again.
 */
import { createHash } from 'node:crypto';
import {
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    eq,
    getDb,
    partnerApplicationModel,
    users
} from '@repo/db';
import { apiLogger } from '../../utils/logger';
import { redundantAddonsPorts } from './redundant-addons.ports';
import { findRedundantPacks, type RedundantAddonsPorts } from './redundant-addons.service';

/** Outbox template mailed to the owner (HOS-3205). */
export const REDUNDANT_ADDONS_NOTICE_TEMPLATE = 'billing.redundant-addons-notice';

/** What happened, for the callers and the tests. */
export type RedundantAddonsNoticeOutcome =
    | 'ENQUEUED'
    | 'ALREADY_ENQUEUED'
    | 'NOTHING_REDUNDANT'
    | 'NO_RECIPIENT';

/**
 * Mails the owner the list of packs that no longer help them, when there is at least one.
 *
 * @param input.userId - The owner.
 * @param input.ports - The reads; defaults to the production ones.
 * @returns The outcome. A missing recipient is logged and skipped, never thrown.
 */
export async function enqueueRedundantAddonsNotice(input: {
    readonly userId: string;
    readonly ports?: RedundantAddonsPorts;
}): Promise<{ readonly outcome: RedundantAddonsNoticeOutcome }> {
    const packs = await findRedundantPacks({
        userId: input.userId,
        ports: input.ports ?? redundantAddonsPorts
    });
    if (packs.length === 0) return { outcome: 'NOTHING_REDUNDANT' };
    const db = getDb();
    const [owner] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);
    if (!owner?.email) {
        apiLogger.warn(
            { userId: input.userId },
            'No account email for the redundant add-ons notice'
        );
        return { outcome: 'NO_RECIPIENT' };
    }
    const locale = await partnerApplicationModel.readAccountLocaleByEmail({
        tx: db,
        email: owner.email
    });
    const setKey = createHash('sha256')
        .update(
            packs
                .map(({ addonInstanceId, reason }) => `${addonInstanceId}:${reason}`)
                .sort()
                .join(',')
        )
        .digest('hex')
        .slice(0, 24);
    const result = await emailOutboxModel.enqueue({
        recipientUserId: input.userId,
        recipientEmail: owner.email,
        template: REDUNDANT_ADDONS_NOTICE_TEMPLATE,
        payload: {
            locale,
            items: packs.map(({ slug, name, targetName, reason }) => ({
                addonSlug: slug,
                addonName: name,
                listingName: targetName,
                reason
            }))
        },
        dedupKey: buildEmailDedupKey({
            recipient: input.userId,
            template: REDUNDANT_ADDONS_NOTICE_TEMPLATE,
            occurrence: buildEventOccurrence({ eventId: `redundant-addons:${setKey}` })
        })
    });
    return { outcome: result.enqueued ? 'ENQUEUED' : 'ALREADY_ENQUEUED' };
}

/**
 * Fire-and-forget wrapper for the triggers: never throws and never delays the caller, because a
 * failed warning must not fail a plan change or a listing edit.
 *
 * @param input.userId - The owner whose packs to re-check.
 * @param input.trigger - What caused the check, for the log.
 */
export function notifyRedundantAddons(input: {
    readonly userId: string;
    readonly trigger: 'PLAN_CHANGE' | 'RUBRO_CHANGE';
}): void {
    void enqueueRedundantAddonsNotice({ userId: input.userId }).catch((error: unknown) =>
        apiLogger.error(
            { error, userId: input.userId, trigger: input.trigger },
            'Redundant add-ons notice failed'
        )
    );
}
