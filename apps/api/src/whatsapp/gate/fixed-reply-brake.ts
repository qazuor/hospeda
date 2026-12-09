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
