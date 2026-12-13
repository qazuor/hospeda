/**
 * WhatsApp link status and unlink (HOS-2185 T-030, spec 6.4, AC-5).
 *
 * Read side and revoke side of the user's link, kept out of the route handlers
 * (business logic stays in the linking layer). The phone is never returned in
 * full: the panel only needs to show which number is linked.
 * Linking never writes `users.contact_info` (spec 6.4.6).
 *
 * @module whatsapp/linking/link-status
 */

import {
    type DrizzleClient,
    type WhatsappLinkModel,
    type WhatsappLinkReviewRequestModel,
    whatsappLinkModel,
    whatsappLinkReviewRequestModel,
    withTransaction
} from '@repo/db';

/** Ports the status functions need from the persistence layer (injectable for tests). */
export interface LinkStatusDeps {
    readonly links: Pick<WhatsappLinkModel, 'findActiveByUser' | 'revoke'>;
    /** HOS-2939: an unlink closes the number's open review request. */
    readonly reviews: Pick<WhatsappLinkReviewRequestModel, 'supersedePendingForPhone'>;
    readonly runInTransaction: <T>(fn: (tx: DrizzleClient | undefined) => Promise<T>) => Promise<T>;
}

const defaultDeps = (): LinkStatusDeps => ({
    links: whatsappLinkModel,
    reviews: whatsappLinkReviewRequestModel,
    runInTransaction: (fn) => withTransaction(fn)
});

/** Link status of a user, as the panel shows it. */
export interface LinkStatus {
    readonly linked: boolean;
    /** Masked number, or `null` when not linked. */
    readonly phoneMasked: string | null;
    /** When the active link was created, or `null` when not linked. */
    readonly linkedAt: Date | null;
}

/**
 * Masks an E.164 number, keeping the 2-digit country code and the last four
 * digits (`+5493442123456` becomes `+54 ••• 3456`).
 *
 * @param input - `phoneE164`: the number as stored (leading `+`, digits only).
 * @returns `phoneMasked`: the masked display form.
 */
export function maskPhone(input: { readonly phoneE164: string }): { readonly phoneMasked: string } {
    const digits = input.phoneE164.replace(/\D/g, '');
    return { phoneMasked: `+${digits.slice(0, 2)} ••• ${digits.slice(-4)}` };
}

/**
 * Reads the active link of a user.
 *
 * @param input - `userId`.
 * @param deps - Persistence ports (defaults to the real model).
 * @returns The status; a revoked link counts as not linked.
 */
export async function getLinkStatus(
    input: { readonly userId: string },
    deps: LinkStatusDeps = defaultDeps()
): Promise<LinkStatus> {
    const link = await deps.links.findActiveByUser({ userId: input.userId });
    if (!link) return { linked: false, phoneMasked: null, linkedAt: null };
    return {
        linked: true,
        phoneMasked: maskPhone({ phoneE164: link.phoneE164 }).phoneMasked,
        linkedAt: link.linkedAt
    };
}

/**
 * Revokes the active link of a user (sets `revoked_at`; the row is kept as
 * history and the user and the phone are free to link again).
 *
 * HOS-2939: records the user as `revoked_by` (kind `USER`) and, in the same
 * transaction, marks any open review request for that number `SUPERSEDED`:
 * the number is free, so there is nothing left for an admin to decide.
 *
 * @param input - `userId` and the current time.
 * @param deps - Persistence ports (defaults to the real model).
 * @returns `unlinked: true` when a link was revoked, `false` when there was none.
 */
export async function unlinkPhone(
    input: { readonly userId: string; readonly now: Date },
    deps: LinkStatusDeps = defaultDeps()
): Promise<{ readonly unlinked: boolean }> {
    return deps.runInTransaction(async (tx) => {
        const revoked = await deps.links.revoke({
            userId: input.userId,
            now: input.now,
            revokedBy: input.userId,
            tx
        });
        if (!revoked) return { unlinked: false };
        await deps.reviews.supersedePendingForPhone({
            phoneE164: revoked.phoneE164,
            now: input.now,
            tx
        });
        return { unlinked: true };
    });
}
