/**
 * HOS-2971: the menu messages (list + text fallback) and the link welcome,
 * whose capability list must come from the account's enabled tools.
 */

import { describe, expect, it, vi } from 'vitest';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import { buildLinkWelcomeOrFallback } from '../../../src/whatsapp/menu/link-welcome-fallback';
import { resolveAvailableMenu } from '../../../src/whatsapp/menu/menu-catalog';
import {
    buildLinkWelcome,
    buildMenuActionsMessage,
    buildMenuCategoriesMessage
} from '../../../src/whatsapp/menu/menu-messages';

describe('buildLinkWelcome', () => {
    it('presents Hospedín, lists only what the enabled tools allow and tells how to open the menu', () => {
        // Act
        const text = buildLinkWelcome({ enabledTools: ['list_reviews', 'get_my_plan'] });

        // Assert
        expect(text).toContain('Hospedín');
        expect(text).toContain('«menu»');
        expect(text).toContain('• Reseñas: ver mis reseñas.');
        expect(text).toContain('• Mi plan: ver mi plan.');
        expect(text).not.toContain('Responder una reseña'.toLowerCase());
        expect(text).not.toContain('Consultas:');
        expect(text).not.toContain('Mis fichas');
    });

    it('changes with the tool list instead of being a fixed paragraph', () => {
        // Act
        const few = buildLinkWelcome({ enabledTools: ['list_reviews'] });
        const more = buildLinkWelcome({
            enabledTools: ['list_reviews', 'reply_review', 'list_inquiries']
        });

        // Assert
        expect(few).not.toBe(more);
        expect(more).toContain('• Reseñas: ver mis reseñas, responder una reseña.');
        expect(more).toContain('• Consultas: ver mis consultas.');
    });

    it('omits the capability list when no menu action is available', () => {
        // Act
        const text = buildLinkWelcome({ enabledTools: [] });

        // Assert
        expect(text).toBe(
            `${WHATSAPP_COPY.linkWelcomeIntro}\n\n${WHATSAPP_COPY.linkWelcomeMenuHint}`
        );
    });
});

describe('buildLinkWelcomeOrFallback', () => {
    it('returns what the builder built', async () => {
        // Arrange
        const build = vi.fn(async () => 'hola');

        // Act
        const text = await buildLinkWelcomeOrFallback({
            build,
            userId: 'u-1',
            toE164: '+5493442123456',
            inboundId: 'in-1'
        });

        // Assert
        expect(text).toBe('hola');
        expect(build).toHaveBeenCalledWith({
            userId: 'u-1',
            toE164: '+5493442123456',
            inboundId: 'in-1'
        });
    });

    it('falls back to the plain confirmation when the builder throws', async () => {
        // Act
        const text = await buildLinkWelcomeOrFallback({
            build: async () => {
                throw new Error('db down');
            },
            userId: 'u-1',
            toE164: '+5493442123456',
            inboundId: 'in-1'
        });

        // Assert
        expect(text).toBe(WHATSAPP_COPY.linkConfirmed);
        expect(text).toContain('Hospedín');
    });
});

describe('menu messages', () => {
    const menu = resolveAvailableMenu({
        enabledTools: ['list_reviews', 'reply_review', 'get_my_plan']
    });

    it('level 1 has one row per available category and a bulleted text twin', () => {
        // Act
        const message = buildMenuCategoriesMessage({ menu });

        // Assert
        expect(message.list.rows.map((row) => row.id)).toEqual([
            'wa_menu:cat:reviews',
            'wa_menu:cat:plan'
        ]);
        expect(message.list.buttonText).toBe(WHATSAPP_COPY.menuButton);
        expect(message.fallbackText).toBe(
            [
                WHATSAPP_COPY.menuBody,
                '• Reseñas',
                '• Mi plan',
                '',
                WHATSAPP_COPY.menuTextFallbackClosing
            ].join('\n')
        );
    });

    it('level 2 has one row per available action of the category', () => {
        // Arrange
        const reviews = menu.find((category) => category.key === 'reviews');
        if (!reviews) throw new Error('reviews category missing');

        // Act
        const message = buildMenuActionsMessage({ category: reviews });

        // Assert
        expect(message.list.rows).toEqual([
            expect.objectContaining({ id: 'wa_menu:act:reviews_list', title: 'Ver mis reseñas' }),
            expect.objectContaining({
                id: 'wa_menu:act:review_reply',
                title: 'Responder una reseña'
            })
        ]);
        expect(message.list.body).toContain('Reseñas');
        expect(message.fallbackText).toContain('• Ver mis reseñas\n• Responder una reseña');
    });
});
