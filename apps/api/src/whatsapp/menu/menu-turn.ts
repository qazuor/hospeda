/**
 * The «menu» inside a conversation turn (HOS-2971). Everything here runs in
 * code: no model call, no gate, nothing counted, nothing stored in the history.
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
 * to the same content as plain text. Never throws on a send failure.
 *
 * @module whatsapp/menu/menu-turn
 */

import { apiLogger } from '../../utils/logger';
import { buildWhatsAppToolContext } from '../agent/channel-context';
import { errorText, sendBestEffort, type Turn } from '../agent/conversation-turn';
import { WHATSAPP_COPY } from '../copy';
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

/** Sends a menu level as a list; its text twin when the list does not leave. */
async function sendMenuMessage(input: {
    readonly turn: Turn;
    readonly message: MenuMessage;
}): Promise<void> {
    const { turn, message } = input;
    try {
        const sent = await turn.deps.sendList({
            userId: turn.userId,
            toE164: turn.toE164,
            inboundId: turn.inbound.id,
            kind: 'reply',
            list: message.list
        });
        if (sent.ok) return;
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
    await sendBestEffort({ turn, kind: 'reply', text: message.fallbackText });
}

/** Level 1, or the "nothing to show" text when the account has no action. */
async function sendCategories(input: {
    readonly turn: Turn;
    readonly menu: readonly AvailableMenuCategory[];
}): Promise<void> {
    const { turn, menu } = input;
    if (menu.length === 0) {
        await sendBestEffort({ turn, kind: 'reply', text: WHATSAPP_COPY.menuEmpty });
        return;
    }
    await sendMenuMessage({ turn, message: buildMenuCategoriesMessage({ menu }) });
}

/**
 * Answers the «menu» keyword with the level-1 list.
 *
 * @param turn - The linked sender's turn.
 */
export async function handleMenuKeyword(turn: Turn): Promise<void> {
    await sendCategories({ turn, menu: availableMenu(turn) });
}

/**
 * Resolves a tap on a menu row (`wa_menu:` payload).
 *
 * @param turn - The linked sender's turn; its inbound carries the payload.
 * @returns `answered` when a list (or its fallback) was sent, `prompt` with
 *   the action's text when the agent must take over.
 */
export async function handleMenuTap(turn: Turn): Promise<MenuTapResult> {
    const menu = availableMenu(turn);
    const payload = parseMenuPayload({ payload: turn.inbound.buttonPayload ?? '' });
    if (payload.kind === 'category') {
        const category = menu.find((candidate) => candidate.key === payload.key);
        if (category) {
            await sendMenuMessage({ turn, message: buildMenuActionsMessage({ category }) });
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
