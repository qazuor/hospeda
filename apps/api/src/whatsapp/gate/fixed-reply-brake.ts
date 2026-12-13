/**
 * Rate brake of the fixed WhatsApp replies (HOS-2921 spec 6.2).
 *
 * After the quota limit, without a plan, or from an unlinked number, the bot
 * answers every message with a fixed text (no model). The only limit is this
 * brake: at most one fixed reply every 10 minutes per phone number, shared by
 * all three cases, so two bots cannot keep each other talking in a tight loop.
 * The subject is the normalized E.164 number (an unlinked number has no user).
 *
 * @module whatsapp/gate/fixed-reply-brake
 */

import { createReplyWindow, type ReleasableReplyWindowPort } from '../linking/reply-window';

/** Minimum gap between two fixed replies to the same number. */
export const WHATSAPP_FIXED_REPLY_INTERVAL_MS = 10 * 60_000;

/**
 * Builds the brake: claim the number's slot before sending, release it when the
 * send fails so a failed reply does not silence the next 10 minutes.
 *
 * @returns A {@link ReleasableReplyWindowPort} keyed by the E.164 number.
 */
export function createFixedReplyBrake(): ReleasableReplyWindowPort {
    return createReplyWindow({
        prefix: 'wa:fixedreply',
        windowMs: WHATSAPP_FIXED_REPLY_INTERVAL_MS
    });
}

/**
 * Minimum gap between two identical «menu» replies (HOS-2971) to the same
 * number: the same keyword, or a tap on the same category. Inside these 10 s a
 * repeat of the same step gets no reply (that is what stops a loop); after
 * them it is answered again. «menu», a category tap, then «menu» again within
 * 10 s of the first «menu» is therefore NOT answered the second time; a few
 * seconds later it is.
 */
export const WHATSAPP_MENU_REPLY_INTERVAL_MS = 10_000;

/** Key namespace of the «menu» brake; never shared with the fixed-reply brake. */
export const WHATSAPP_MENU_REPLY_PREFIX = 'wa:menureply';

/**
 * Builds the brake of the «menu» replies (HOS-2971). Its own namespace, so the
 * menu never spends the slot of a not-in-plan or limit reply. The caller keys
 * it by number AND menu target, so the two-level flow (keyword, then a
 * category) is never braked, but repeating one step within
 * {@link WHATSAPP_MENU_REPLY_INTERVAL_MS} is. A caller whose reply did not leave
 * releases the slot.
 *
 * @returns A {@link ReleasableReplyWindowPort}.
 */
export function createMenuReplyBrake(): ReleasableReplyWindowPort {
    return createReplyWindow({
        prefix: WHATSAPP_MENU_REPLY_PREFIX,
        windowMs: WHATSAPP_MENU_REPLY_INTERVAL_MS
    });
}
