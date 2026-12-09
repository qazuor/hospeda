/**
 * Maps WhatsApp link review rows to the admin API shapes (HOS-2939 §6.4).
 *
 * One rule lives here so the list and the detail agree: a `PENDING` request
 * whose number has no active link any more (the owner unlinked) is SHOWN as
 * `SUPERSEDED` and cannot be resolved (AC-17). The row itself becomes
 * `SUPERSEDED` when an admin tries to act on it, or when the owner's unlink
 * already closed it.
 *
 * @module whatsapp/linking/link-review-view
 */

import type {
    LinkReviewAccount,
    LinkReviewDetailRow,
    SelectWhatsappLinkReviewRequest
} from '@repo/db';
import type {
    WhatsAppLinkReviewAccount,
    WhatsAppLinkReviewDetail,
    WhatsAppLinkReviewListItem,
    WhatsAppLinkReviewStatus
} from '@repo/schemas';

const iso = (date: Date | null): string | null => (date ? date.toISOString() : null);

/**
 * Status as the admin sees it.
 *
 * @param args.request - The stored row.
 * @param args.hasActiveLink - Whether the number still has an active link.
 */
export function effectiveLinkReviewStatus(args: {
    readonly request: Pick<SelectWhatsappLinkReviewRequest, 'status'>;
    readonly hasActiveLink: boolean;
}): WhatsAppLinkReviewStatus {
    const status = args.request.status as WhatsAppLinkReviewStatus;
    return status === 'PENDING' && !args.hasActiveLink ? 'SUPERSEDED' : status;
}

/** Whether the bot still owes the outcome to the number (D-5). */
const noticePending = (request: SelectWhatsappLinkReviewRequest): boolean =>
    (request.status === 'REVOKED' || request.status === 'REJECTED') &&
    request.requesterNotifiedAt === null;

/**
 * One list row.
 *
 * @param args.request - The stored row.
 * @param args.activeLinkLinkedAt - When the number's active link was made, or null.
 */
export function toLinkReviewListItem(args: {
    readonly request: SelectWhatsappLinkReviewRequest;
    readonly activeLinkLinkedAt: Date | null;
}): WhatsAppLinkReviewListItem {
    const { request } = args;
    return {
        id: request.id,
        phoneE164: request.phoneE164,
        status: effectiveLinkReviewStatus({
            request,
            hasActiveLink: args.activeLinkLinkedAt !== null
        }),
        requestedAt: request.requestedAt.toISOString(),
        resolvedAt: iso(request.resolvedAt),
        activeLinkLinkedAt: iso(args.activeLinkLinkedAt),
        whatsappNoticePending: noticePending(request)
    };
}

const toAccount = (account: LinkReviewAccount | null): WhatsAppLinkReviewAccount | null =>
    account
        ? {
              id: account.id,
              email: account.email,
              displayName: account.displayName,
              lifecycleState: account.lifecycleState,
              deleted: account.deletedAt !== null
          }
        : null;

/**
 * The detail view.
 *
 * @param row - What the model returned.
 */
export function toLinkReviewDetail(row: LinkReviewDetailRow): WhatsAppLinkReviewDetail {
    const item = toLinkReviewListItem({
        request: row.request,
        activeLinkLinkedAt: row.activeLink?.linkedAt ?? null
    });
    return {
        ...item,
        resolutionReason: row.request.resolutionReason,
        resolvedBy: row.request.resolvedBy,
        requesterNotifiedAt: iso(row.request.requesterNotifiedAt),
        activeLink: row.activeLink
            ? {
                  id: row.activeLink.id,
                  linkedAt: row.activeLink.linkedAt.toISOString(),
                  account: toAccount(row.activeLinkAccount)
              }
            : null,
        requesterAccount: toAccount(row.requesterAccount),
        canResolve: item.status === 'PENDING'
    };
}
