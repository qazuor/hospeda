/**
 * HOS-2971: the «menu» catalog. Covers WhatsApp's list limits over the WHOLE
 * catalog (so a new row cannot break the send), the keyword normalization, the
 * row ids and the tool gating of actions and categories.
 */

import { describe, expect, it } from 'vitest';
import { MCP_TOOL_DEFINITIONS } from '../../../src/mcp/tools/registry';
import { WHATSAPP_USAGE_TOOL_NAME } from '../../../src/whatsapp/agent/usage-tool';
import {
    WHATSAPP_LIST_BODY_LIMIT,
    WHATSAPP_LIST_BUTTON_LIMIT,
    WHATSAPP_LIST_MAX_ROWS,
    WHATSAPP_LIST_ROW_DESCRIPTION_LIMIT,
    WHATSAPP_LIST_ROW_ID_LIMIT,
    WHATSAPP_LIST_ROW_TITLE_LIMIT,
    WHATSAPP_LIST_SECTION_TITLE_LIMIT,
    WhatsAppListMessageSchema
} from '../../../src/whatsapp/channel/whatsapp-list';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import {
    isMenuKeyword,
    isMenuPayload,
    MENU_CATALOG,
    menuActionId,
    menuCategoryId,
    parseMenuPayload,
    resolveAvailableMenu
} from '../../../src/whatsapp/menu/menu-catalog';
import {
    buildMenuActionsMessage,
    buildMenuCategoriesMessage
} from '../../../src/whatsapp/menu/menu-messages';

const ALL_TOOLS = MENU_CATALOG.flatMap((category) =>
    category.actions.flatMap((action) => action.tools)
);

describe('MENU_CATALOG limits (WhatsApp list messages)', () => {
    it('has at most 10 categories, each with 1 to 10 actions', () => {
        // Assert
        expect(MENU_CATALOG.length).toBeGreaterThan(0);
        expect(MENU_CATALOG.length).toBeLessThanOrEqual(WHATSAPP_LIST_MAX_ROWS);
        for (const category of MENU_CATALOG) {
            expect(category.actions.length, category.key).toBeGreaterThan(0);
            expect(category.actions.length, category.key).toBeLessThanOrEqual(
                WHATSAPP_LIST_MAX_ROWS
            );
        }
    });

    it('keeps every row title, description and id within the limits', () => {
        // Arrange
        const rows = [
            ...MENU_CATALOG.map((c) => ({ ...c, id: menuCategoryId(c.key) })),
            ...MENU_CATALOG.flatMap((c) =>
                c.actions.map((a) => ({ ...a, id: menuActionId(a.key) }))
            )
        ];

        // Assert
        for (const row of rows) {
            expect(row.title.length, row.title).toBeLessThanOrEqual(WHATSAPP_LIST_ROW_TITLE_LIMIT);
            expect(row.title.length, row.key).toBeGreaterThan(0);
            expect(row.description.length, row.description).toBeLessThanOrEqual(
                WHATSAPP_LIST_ROW_DESCRIPTION_LIMIT
            );
            expect(row.id.length, row.id).toBeLessThanOrEqual(WHATSAPP_LIST_ROW_ID_LIMIT);
        }
    });

    it('keeps the fixed list copy within the limits', () => {
        // Assert
        expect(WHATSAPP_COPY.menuBody.length).toBeLessThanOrEqual(WHATSAPP_LIST_BODY_LIMIT);
        expect(WHATSAPP_COPY.menuButton.length).toBeLessThanOrEqual(WHATSAPP_LIST_BUTTON_LIMIT);
        expect(WHATSAPP_COPY.menuActionsButton.length).toBeLessThanOrEqual(
            WHATSAPP_LIST_BUTTON_LIMIT
        );
        expect(WHATSAPP_COPY.menuSectionTitle.length).toBeLessThanOrEqual(
            WHATSAPP_LIST_SECTION_TITLE_LIMIT
        );
        expect(WHATSAPP_COPY.menuActionsSectionTitle.length).toBeLessThanOrEqual(
            WHATSAPP_LIST_SECTION_TITLE_LIMIT
        );
    });

    it('builds lists that pass the client schema at both levels with every tool enabled', () => {
        // Arrange
        const menu = resolveAvailableMenu({ enabledTools: ALL_TOOLS });

        // Act
        const level1 = buildMenuCategoriesMessage({ menu });
        const level2 = menu.map((category) => buildMenuActionsMessage({ category }));

        // Assert
        expect(WhatsAppListMessageSchema.safeParse(level1.list).success).toBe(true);
        for (const message of level2) {
            expect(WhatsAppListMessageSchema.safeParse(message.list).success).toBe(true);
        }
    });

    it('uses unique keys and a non-empty prompt for every action', () => {
        // Arrange
        const categoryKeys = MENU_CATALOG.map((c) => c.key);
        const actions = MENU_CATALOG.flatMap((c) => c.actions);

        // Assert
        expect(new Set(categoryKeys).size).toBe(categoryKeys.length);
        expect(new Set(actions.map((a) => a.key)).size).toBe(actions.length);
        for (const action of actions) {
            expect(action.prompt.trim().length, action.key).toBeGreaterThan(0);
            expect(action.tools.length, action.key).toBeGreaterThan(0);
        }
    });

    it('only names tools the agent can actually be given', () => {
        // Arrange
        const known = new Set([
            ...MCP_TOOL_DEFINITIONS.map((definition) => definition.name),
            WHATSAPP_USAGE_TOOL_NAME
        ]);

        // Assert
        expect(ALL_TOOLS.filter((tool) => !known.has(tool))).toEqual([]);
    });
});

describe('isMenuKeyword', () => {
    it.each([
        'menu',
        'Menu',
        'MENU',
        'menú',
        'Menú',
        'MENÚ',
        ' menu ',
        '\tmenú\n'
    ])('matches %j', (text) => {
        // Act + Assert
        expect(isMenuKeyword({ text })).toBe(true);
    });

    it.each([
        'menus',
        'el menu',
        'menu por favor',
        'me nu',
        '',
        'hola'
    ])('does not match %j', (text) => {
        // Act + Assert
        expect(isMenuKeyword({ text })).toBe(false);
    });

    it('does not match a missing body', () => {
        // Act + Assert
        expect(isMenuKeyword({ text: null })).toBe(false);
    });
});

describe('menu payloads', () => {
    it('round-trips category and action ids', () => {
        // Act + Assert
        expect(parseMenuPayload({ payload: menuCategoryId('reviews') })).toEqual({
            kind: 'category',
            key: 'reviews'
        });
        expect(parseMenuPayload({ payload: menuActionId('reviews_list') })).toEqual({
            kind: 'action',
            key: 'reviews_list'
        });
    });

    it('reads a malformed menu id as unknown', () => {
        // Act + Assert
        expect(parseMenuPayload({ payload: 'wa_menu:' })).toEqual({ kind: 'unknown' });
        expect(parseMenuPayload({ payload: 'wa_menu:zzz:x' })).toEqual({ kind: 'unknown' });
        expect(parseMenuPayload({ payload: 'wa_menu:cat:a:b' })).toEqual({ kind: 'unknown' });
    });

    it('tells menu ids from confirmation and link-review buttons', () => {
        // Act + Assert
        expect(isMenuPayload({ payload: menuCategoryId('help') })).toBe(true);
        expect(isMenuPayload({ payload: 'wa_send:abc' })).toBe(false);
        expect(isMenuPayload({ payload: 'wa_link_review:request' })).toBe(false);
        expect(isMenuPayload({ payload: null })).toBe(false);
    });
});

describe('resolveAvailableMenu (tool gating)', () => {
    it('hides an action whose tool is not enabled, keeping its siblings', () => {
        // Act
        const menu = resolveAvailableMenu({ enabledTools: ['list_reviews'] });

        // Assert
        expect(menu.map((c) => c.key)).toEqual(['reviews']);
        expect(menu[0]?.actions.map((a) => a.key)).toEqual(['reviews_list']);
    });

    it('hides a category with no available action', () => {
        // Act
        const menu = resolveAvailableMenu({ enabledTools: ['get_listing_stats'] });

        // Assert
        expect(menu.map((c) => c.key)).toEqual(['stats']);
        expect(menu.some((c) => c.key === 'reviews')).toBe(false);
    });

    it('requires EVERY tool an action declares', () => {
        // Arrange
        const catalog = [
            {
                key: 'x',
                title: 'X',
                description: 'x',
                actions: [
                    { key: 'both', title: 'B', description: 'b', tools: ['a', 'b'], prompt: 'p' }
                ]
            }
        ];

        // Act + Assert
        expect(resolveAvailableMenu({ enabledTools: ['a'], catalog })).toEqual([]);
        expect(resolveAvailableMenu({ enabledTools: ['a', 'b'], catalog })).toHaveLength(1);
    });

    it('offers nothing when no tool is enabled', () => {
        // Act + Assert
        expect(resolveAvailableMenu({ enabledTools: [] })).toEqual([]);
    });
});
