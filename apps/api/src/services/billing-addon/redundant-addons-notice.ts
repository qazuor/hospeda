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

/** What caused the check. */
export type RedundantAddonsTrigger = 'PLAN_CHANGE' | 'RUBRO_CHANGE';

/**
 * How long after a plan change the mail may still go out. A coverage event carries no "this was
 * an upgrade" flag (a renewal or a scheduled change emits the same one), so the data decides:
 * only a plan change this recent explains a redundant pack. It also keeps the first coverage
 * event after a deploy from mailing every owner whose pack went redundant long ago.
 */
export const PLAN_CHANGE_NOTICE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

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
    readonly trigger: RedundantAddonsTrigger;
    readonly ports?: RedundantAddonsPorts;
    readonly now?: Date;
}): Promise<{ readonly outcome: RedundantAddonsNoticeOutcome }> {
    const now = input.now ?? new Date();
    const found = await findRedundantPacks({
        userId: input.userId,
        ports: input.ports ?? redundantAddonsPorts
    });
    // The mail names only what the trigger explains: a plan change explains packs the new plan
    // covers, a rubro change explains packs the rubro does not use. Anything else that is
    // redundant already stays visible in the panel, and is not news.
    const packs = found.filter((pack) =>
        input.trigger === 'RUBRO_CHANGE'
            ? pack.reason === 'RUBRO_UNUSED'
            : pack.reason === 'PLAN_COVERS' &&
              pack.planChangedAt !== null &&
              now.getTime() - pack.planChangedAt.getTime() <= PLAN_CHANGE_NOTICE_WINDOW_MS
    );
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

const inFlight = new Set<Promise<void>>();

/** Waits until every running redundant add-ons check has finished (graceful shutdown). */
export async function drainRedundantAddonsNotices(): Promise<void> {
    while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
}

/**
 * Fire-and-forget wrapper for the triggers: never throws and never delays the caller, because a
 * failed warning must not fail a plan change or a listing edit.
 *
 * @param input.userId - The owner whose packs to re-check.
 * @param input.trigger - What caused the check.
 */
export function notifyRedundantAddons(input: {
    readonly userId: string;
    readonly trigger: RedundantAddonsTrigger;
}): void {
    const run = enqueueRedundantAddonsNotice({ userId: input.userId, trigger: input.trigger })
        .then(() => undefined)
        .catch((error: unknown) =>
            apiLogger.error(
                { error, userId: input.userId, trigger: input.trigger },
                'Redundant add-ons notice failed'
            )
        );
    inFlight.add(run);
    void run.finally(() => inFlight.delete(run));
}
