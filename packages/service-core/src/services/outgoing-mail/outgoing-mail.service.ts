import { getDb, outgoingMailModel, outgoingMailTimelineModel } from '@repo/db';
import { type OutgoingMailFilter, ServiceErrorCode } from '@repo/schemas';
import { type Actor, ServiceError } from '../../types/index.js';
import { checkCanViewDirectEmail } from '../direct-email/direct-email.permissions.js';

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
