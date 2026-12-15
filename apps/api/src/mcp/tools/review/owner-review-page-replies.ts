/**
 * @file owner-review-page-replies.ts
 * @description The owner's live replies for one page of `list_reviews` rows, which
 * mix verticals (HOS-2707): one lookup per replyable vertical, each against ITS reply
 * table, merged by review id. Kept apart from `owner-review-replies.ts` (the
 * single-vertical reader) so `list-reviews.ts` stays under the file size limit.
 */

import type { OwnerReviewRow } from './owner-review-reader';
import { type OwnerReviewReply, readOwnerReviewReplies } from './owner-review-replies';
import type { ReviewReplyVertical } from './review-reply-access';
import { isReplyableVertical } from './review-reply-verticals';

/**
 * The owner's live replies of the page, one lookup per replyable vertical (a
 * review id is looked up in its own vertical's reply table only), merged by
 * review id.
 */
export async function readOwnerRepliesOfRows({
    rows
}: {
    readonly rows: readonly OwnerReviewRow[];
}): Promise<ReadonlyMap<string, OwnerReviewReply>> {
    const byVertical = new Map<ReviewReplyVertical, string[]>();
    for (const row of rows) {
        if (!isReplyableVertical({ vertical: row.vertical })) continue;
        byVertical.set(row.vertical, [...(byVertical.get(row.vertical) ?? []), row.id]);
    }
    const maps = await Promise.all(
        [...byVertical].map(([vertical, reviewIds]) =>
            readOwnerReviewReplies({ reviewIds, vertical })
        )
    );
    return new Map(maps.flatMap((map) => [...map]));
}
