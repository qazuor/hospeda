/**
 * @file review-reply-verticals.ts
 * @description Which verticals' reviews the assistant can reply to (HOS-2926,
 * owner decision D-3).
 *
 * One typed row per `VerticalEnum` value, checked exhaustive by the compiler
 * (`satisfies Record<VerticalEnum, ...>`) and by a test. Accommodation (HOS-2199)
 * and, since HOS-2707, venue and experience have an owner reply (table, service
 * and route); every other vertical answers an honest refusal. Adding a vertical,
 * once its reply exists, is adding a row here: no tool code branches on the
 * vertical.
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
    [VerticalEnum.VENUE]: { supported: true },
    [VerticalEnum.EXPERIENCE]: { supported: true },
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
export function isReplyableVertical(input: {
    readonly vertical: VerticalEnum;
}): input is { readonly vertical: ReplyableVertical } {
    return REVIEW_REPLY_SUPPORT[input.vertical].supported;
}
