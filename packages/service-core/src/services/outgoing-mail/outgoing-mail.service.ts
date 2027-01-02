import type { Clock } from '@repo/billing-verticals-contract';
import { getDb, outgoingMailModel, outgoingMailTimelineModel } from '@repo/db';
import { type OutgoingMailFilter, ServiceErrorCode } from '@repo/schemas';
import { type Actor, ServiceError } from '../../types/index.js';
import { checkCanViewDirectEmail } from '../direct-email/direct-email.permissions.js';

export { resendOutgoingMail } from './outgoing-mail-resend.js';

/** Reports recent delivery counts without presenting missing evidence as zero deliveries. */
export async function summarizeOutgoingMail({
    actor,
    clock
}: {
    readonly actor: Actor;
    readonly clock: Clock;
}) {
    checkCanViewDirectEmail(actor);
    const now = clock.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const dayAgo = new Date(now.getTime() - dayMs);
    const weekAgo = new Date(now.getTime() - 7 * dayMs);
    const { windows, lastNoticeAt } = await outgoingMailModel.summarize({ now, dayAgo, weekAgo });
    const withoutNotice = windows.find(({ period }) => period === '24h')?.withoutNotice ?? 0;
    const state =
        lastNoticeAt && (lastNoticeAt >= dayAgo || withoutNotice === 0)
            ? ('ok' as const)
            : withoutNotice >= 5
              ? ('no_notices' as const)
              : ('unknown' as const);
    return {
        asOf: now.toISOString(),
        windows: windows.map((window) => ({
            ...window,
            delivered:
                window.delivered > 0 ||
                (lastNoticeAt && lastNoticeAt >= (window.period === '24h' ? dayAgo : weekAgo))
                    ? window.delivered
                    : null
        })),
        provider: { lastNoticeAt: lastNoticeAt?.toISOString() ?? null, state }
    };
}

/** Lists safe outgoing-mail metadata for an authorized operator. */
export function listOutgoingMail({
    actor,
    filter
}: {
    readonly actor: Actor;
    readonly filter: OutgoingMailFilter;
}) {
    checkCanViewDirectEmail(actor);
    return outgoingMailModel.list(filter);
}

/** Reads safe mail metadata and chronological history from a single snapshot. */
export function getOutgoingMail({ actor, id }: { readonly actor: Actor; readonly id: string }) {
    checkCanViewDirectEmail(actor);
    return getDb().transaction(
        async (tx) => {
            const mail = await outgoingMailModel.findById(id, tx);
            if (!mail)
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Outgoing mail not found');
            const timeline = await outgoingMailTimelineModel.findTimeline(
                { id, source: mail.source },
                tx
            );
            return { mail, timeline };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' }
    );
}
