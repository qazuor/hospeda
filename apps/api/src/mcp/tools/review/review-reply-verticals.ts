/**
 * @file review-reply-verticals.ts
 * @description Which verticals' reviews the assistant can reply to (HOS-2926,
 * owner decision D-3).
 *
 * One typed row per `VerticalEnum` value, checked exhaustive by the compiler
 * (`satisfies Record<VerticalEnum, ...>`) and by a test. Today only
 * accommodation has an owner reply (table, service, route and portal page,
 * HOS-2199); every other vertical answers an honest refusal. Adding a vertical,
 * once its reply exists in the panel, is adding a row here: no tool code
 * branches on the vertical.
 */

import { VerticalEnum } from '@repo/schemas';

/** Whether a vertical's reviews can be replied to from the assistant. */
export interface ReviewReplySupport {
    /** `true` when an owner reply exists for this vertical's reviews. */
    readonly supported: boolean;
}

/** The review-reply support of every vertical. */
export const REVIEW_REPLY_SUPPORT = {
    [VerticalEnum.ACCOMMODATION]: { supported: true },
    [VerticalEnum.VENUE]: { supported: false },
    [VerticalEnum.EXPERIENCE]: { supported: false },
    [VerticalEnum.TOURIST]: { supported: false },
    [VerticalEnum.PARTNER]: { supported: false }
} as const satisfies Readonly<Record<VerticalEnum, ReviewReplySupport>>;

/** A vertical whose reviews can be replied to today. */
export type ReplyableVertical = {
    [K in keyof typeof REVIEW_REPLY_SUPPORT]: (typeof REVIEW_REPLY_SUPPORT)[K]['supported'] extends true
        ? K
        : never;
}[keyof typeof REVIEW_REPLY_SUPPORT];

/**
 * Whether reviews of a vertical can be replied to from the assistant.
 *
 * @param input.vertical - The reviewed listing's vertical
 * @returns `true` only for a vertical with an owner reply
 */
export function isReplyableVertical({
    vertical
}: {
    readonly vertical: VerticalEnum;
}): vertical is ReplyableVertical {
    return REVIEW_REPLY_SUPPORT[vertical].supported;
}
