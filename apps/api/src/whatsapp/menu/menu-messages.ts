/**
 * Messages of the «menu» and of the link welcome (HOS-2971), built from the
 * menu the account may see ({@link resolveAvailableMenu}). Pure: no I/O.
 *
 * Every list has a plain-text twin with the same content, sent when the list
 * cannot be delivered.
 *
 * @module whatsapp/menu/menu-messages
 */

import type { WhatsAppListMessage } from '../channel/whatsapp-list';
import { WHATSAPP_COPY } from '../copy';
import {
    type AvailableMenuCategory,
    menuActionId,
    menuCategoryId,
    resolveAvailableMenu
} from './menu-catalog';

/** One menu level: the list and its text fallback. */
export interface MenuMessage {
    readonly list: WhatsAppListMessage;
    readonly fallbackText: string;
}

/** Bulleted lines of row titles plus the closing line. */
const bulletedText = (input: {
    readonly heading: string;
    readonly titles: readonly string[];
}): string =>
    [
        input.heading,
        ...input.titles.map((title) => `• ${title}`),
        '',
        WHATSAPP_COPY.menuTextFallbackClosing
    ].join('\n');

/**
 * Level 1: one row per available category.
 *
 * @param input - `menu`: the account's available categories (at least one).
 * @returns The list and its text fallback.
 */
export function buildMenuCategoriesMessage(input: {
    readonly menu: readonly AvailableMenuCategory[];
}): MenuMessage {
    return {
        list: {
            body: WHATSAPP_COPY.menuBody,
            buttonText: WHATSAPP_COPY.menuButton,
            sectionTitle: WHATSAPP_COPY.menuSectionTitle,
            rows: input.menu.map((category) => ({
                id: menuCategoryId(category.key),
                title: category.title,
                description: category.description
            }))
        },
        fallbackText: bulletedText({
            heading: WHATSAPP_COPY.menuBody,
            titles: input.menu.map((category) => category.title)
        })
    };
}

/**
 * Level 2: one row per available action of a category.
 *
 * @param input - `category`: an available category (at least one action).
 * @returns The list and its text fallback.
 */
export function buildMenuActionsMessage(input: {
    readonly category: AvailableMenuCategory;
}): MenuMessage {
    const body = `${input.category.title}: elegí qué querés hacer.`;
    return {
        list: {
            body,
            buttonText: WHATSAPP_COPY.menuActionsButton,
            sectionTitle: WHATSAPP_COPY.menuActionsSectionTitle,
            rows: input.category.actions.map((action) => ({
                id: menuActionId(action.key),
                title: action.title,
                description: action.description
            }))
        },
        fallbackText: bulletedText({
            heading: body,
            titles: input.category.actions.map((action) => action.title)
        })
    };
}

/** First letter in lower case, so a row title reads inside a sentence. */
const lowerFirst = (text: string): string =>
    text.length === 0 ? text : `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

/**
 * The one-time welcome sent when a number is linked (HOS-2971): the name, what
 * the assistant can do FOR THIS ACCOUNT (derived from its enabled tools through
 * the menu catalog, never a fixed paragraph) and the «menu» hint.
 *
 * @param input - `enabledTools`: the tools the agent is given for the account.
 * @returns The welcome text.
 */
export function buildLinkWelcome(input: { readonly enabledTools: readonly string[] }): string {
    const menu = resolveAvailableMenu({ enabledTools: input.enabledTools });
    const intro = WHATSAPP_COPY.linkWelcomeIntro;
    const hint = WHATSAPP_COPY.linkWelcomeMenuHint;
    if (menu.length === 0) return `${intro}\n\n${hint}`;
    const lines = menu.map(
        (category) =>
            `• ${category.title}: ${category.actions.map((action) => lowerFirst(action.title)).join(', ')}.`
    );
    return [intro, '', WHATSAPP_COPY.linkWelcomeCapabilities, ...lines, '', hint].join('\n');
}
