/**
 * The «menu» inside a conversation turn (HOS-2971). Everything here runs in
 * code: no model call, no quota gate, nothing counted, nothing stored in the
 * history.
 *
 * - The gate's pilot rule still applies: an account outside
 *   `HOSPEDA_WHATSAPP_PILOT_USER_IDS` (when set) gets silence, as everywhere.
 * - Every list (or its text twin) is rate-braked per number AND menu target
 *   (`deps.menuBrake`, 10 s): the keyword and each category tap may each be
 *   answered once per 10 s, so a loop stops getting replies. Different steps
 *   (keyword, then a category) never brake each other; repeating the SAME step
 *   inside 10 s gets silence, after that it is answered again. A reply that did
 *   not leave hands its slot back.
 *
 * - The keyword answers the level-1 list (the categories).
 * - A category tap answers its level-2 list (the actions).
 * - An action tap hands the action's prompt back to the handler, which runs it
 *   through the normal agent pipeline as if the owner had typed it.
 * - A tap on a row the account can no longer use (stale list, a permission
 *   that changed) answers the level-1 list again.
 *
 * The menu shown is derived from the same tool list the agent gets
 * (`deps.buildTools`). Every message is a reply inside the 24 h service window
 * (the sender refuses it otherwise); a list that cannot be delivered falls back
 * to the same content as plain text, except when the window is closed (the text
 * would be refused too). Never throws on a send failure.
 *
 * @module whatsapp/menu/menu-turn
 */

import { apiLogger } from '../../utils/logger';
import { buildWhatsAppToolContext } from '../agent/channel-context';
import { errorText, sendBestEffort, type Turn } from '../agent/conversation-turn';
import { WHATSAPP_COPY } from '../copy';
import { isInWhatsAppPilot } from '../gate/pilot-allowlist';
import { type AvailableMenuCategory, parseMenuPayload, resolveAvailableMenu } from './menu-catalog';
import {
    buildMenuActionsMessage,
    buildMenuCategoriesMessage,
    type MenuMessage
} from './menu-messages';

/** What a menu tap resolved to. */
export type MenuTapResult =
    | { readonly kind: 'answered' }
    /** An action: its prompt goes to the agent as the owner's message. */
    | { readonly kind: 'prompt'; readonly text: string };

/** The menu the turn's account may see, from the agent's own tool list. */
function availableMenu(turn: Turn): readonly AvailableMenuCategory[] {
    const tools = turn.deps.buildTools({
        actor: turn.actor,
        context: buildWhatsAppToolContext({ locale: 'es' }),
        now: turn.deps.now,
        reply: { toE164: turn.toE164, inboundId: turn.inbound.id }
    });
    return resolveAvailableMenu({ enabledTools: tools.map((tool) => tool.name) });
}

/** Brake target of the level-1 list (keyword and stale-row resends). */
const CATEGORIES_TARGET = 'categories';

/** Whether the account passes the pilot allowlist; logs the silence when not. */
function passesPilot(turn: Turn): boolean {
    if (isInWhatsAppPilot({ userId: turn.userId, pilotUserIds: turn.deps.pilotUserIds() })) {
        return true;
    }
    apiLogger.info({
        message: 'WhatsApp menu stayed silent: account outside the pilot',
        inboundId: turn.inbound.id
    });
    return false;
}

/**
 * Sends one braked menu reply: claims the slot of (number, target) first,
 * stays silent when it is taken, and hands it back when nothing left.
 */
async function sendBraked(input: {
    readonly turn: Turn;
    readonly target: string;
    readonly send: () => Promise<boolean>;
}): Promise<void> {
    const { turn, target, send } = input;
    const subject = `${turn.toE164}|${target}`;
    const slot = await turn.deps.menuBrake.claim({ subject, now: turn.deps.now() });
    if (!slot.first) {
        apiLogger.info({
            message: 'WhatsApp menu reply braked (repeated too soon)',
            inboundId: turn.inbound.id
        });
        return;
    }
    let delivered = false;
    try {
        delivered = await send();
    } finally {
        // A reply that never left must not cost the number the window.
        if (!delivered) await turn.deps.menuBrake.release({ subject });
    }
}

/**
 * Sends a menu level as a list; its text twin when the list does not leave,
 * unless the window is closed (the text would be refused for the same reason).
 *
 * @returns Whether something left.
 */
async function sendMenuMessage(input: {
    readonly turn: Turn;
    readonly message: MenuMessage;
}): Promise<boolean> {
    const { turn, message } = input;
    try {
        const sent = await turn.deps.sendList({
            userId: turn.userId,
            toE164: turn.toE164,
            inboundId: turn.inbound.id,
            kind: 'reply',
            list: message.list
        });
        if (sent.ok) return true;
        if (sent.code === 'window_closed') {
            apiLogger.warn({
                message: 'WhatsApp menu list refused: window closed; no fallback',
                inboundId: turn.inbound.id
            });
            return false;
        }
        apiLogger.warn({
            message: 'WhatsApp menu list not sent; falling back to text',
            inboundId: turn.inbound.id,
            code: sent.code
        });
    } catch (error) {
        apiLogger.warn({
            message: 'WhatsApp menu list could not be sent; falling back to text',
            inboundId: turn.inbound.id,
            error: errorText(error)
        });
    }
    return sendBestEffort({ turn, kind: 'reply', text: message.fallbackText });
}

/** Level 1, or the "nothing to show" text when the account has no action. */
async function sendCategories(input: {
    readonly turn: Turn;
    readonly menu: readonly AvailableMenuCategory[];
}): Promise<void> {
    const { turn, menu } = input;
    await sendBraked({
        turn,
        target: CATEGORIES_TARGET,
        send: () =>
            menu.length === 0
                ? sendBestEffort({ turn, kind: 'reply', text: WHATSAPP_COPY.menuEmpty })
                : sendMenuMessage({ turn, message: buildMenuCategoriesMessage({ menu }) })
    });
}

/**
 * Answers the «menu» keyword with the level-1 list.
 *
 * @param turn - The linked sender's turn.
 */
export async function handleMenuKeyword(turn: Turn): Promise<void> {
    if (!passesPilot(turn)) return;
    await sendCategories({ turn, menu: availableMenu(turn) });
}

/**
 * Resolves a tap on a menu row (`wa_menu:` payload).
 *
 * @param turn - The linked sender's turn; its inbound carries the payload.
 * @returns `answered` when the tap was answered (or silenced: pilot, brake),
 *   `prompt` with the action's text when the agent must take over.
 */
export async function handleMenuTap(turn: Turn): Promise<MenuTapResult> {
    if (!passesPilot(turn)) return { kind: 'answered' };
    const menu = availableMenu(turn);
    const payload = parseMenuPayload({ payload: turn.inbound.buttonPayload ?? '' });
    if (payload.kind === 'category') {
        const category = menu.find((candidate) => candidate.key === payload.key);
        if (category) {
            await sendBraked({
                turn,
                target: `category:${category.key}`,
                send: () =>
                    sendMenuMessage({ turn, message: buildMenuActionsMessage({ category }) })
            });
            return { kind: 'answered' };
        }
    }
    if (payload.kind === 'action') {
        const action = menu
            .flatMap((category) => category.actions)
            .find((candidate) => candidate.key === payload.key);
        if (action) return { kind: 'prompt', text: action.prompt };
    }
    apiLogger.info({
        message: 'WhatsApp menu tap on a row the account cannot use; menu sent again',
        inboundId: turn.inbound.id
    });
    await sendCategories({ turn, menu });
    return { kind: 'answered' };
}
