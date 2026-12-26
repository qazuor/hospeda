import type { EmailOutboxRow } from '@repo/db';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import enNotifications from '../../../../packages/i18n/src/locales/en/notifications.json';
import esNotifications from '../../../../packages/i18n/src/locales/es/notifications.json';
import ptNotifications from '../../../../packages/i18n/src/locales/pt/notifications.json';
import { buildOutboxSenderRender } from '../../src/cron/jobs/email-outbox-sender.job.js';
import { resolveRedundantAddonsMailCopy } from '../../src/utils/billing-redundant-addons-mail-copy.js';

const notifications = {
    es: esNotifications.redundantAddons,
    en: enNotifications.redundantAddons,
    pt: ptNotifications.redundantAddons
} as const;

const items = [
    {
        addonSlug: 'not-in-the-catalog',
        addonName: 'Eventos +5',
        listingName: 'La Barra',
        reason: 'PLAN_COVERS' as const
    },
    {
        addonSlug: 'not-in-the-catalog-2',
        addonName: 'Lista +100',
        listingName: null,
        reason: 'RUBRO_UNUSED' as const
    }
];

function row(payload: Record<string, unknown>): EmailOutboxRow {
    return {
        id: 'outbox-redundant-addons',
        recipientUserId: 'user-1',
        recipientEmail: 'owner@example.test',
        template: 'billing.redundant-addons-notice',
        channel: 'email',
        payload,
        sendAfter: null,
        status: 'processing',
        dedupKey: 'redundant-addons',
        lockedBy: 'test',
        lockedUntil: new Date('2026-12-22T12:05:00.000Z'),
        attempts: 0,
        providerMessageId: null,
        lastError: null,
        correlationId: null,
        resentFromId: null,
        createdAt: new Date('2026-12-22T12:00:00.000Z'),
        updatedAt: new Date('2026-12-22T12:00:00.000Z')
    };
}

describe('HOS-3205 redundant add-ons mail', () => {
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('renders the %s mail through the production sender with each pack and its reason', async (locale) => {
        // Arrange
        const render = buildOutboxSenderRender({
            siteUrl: 'https://hospeda.test',
            readListingNames: async () => new Map()
        });
        const copy = notifications[locale];

        // Act
        const result = await render({ row: row({ locale, items }) });
        const html = renderToStaticMarkup(result.react);

        // Assert
        expect(result.subject).toBe(copy.subject);
        expect(html).toContain('Eventos +5');
        expect(html).toContain('La Barra');
        expect(html).toContain(copy.reasonPlanCovers);
        expect(html).toContain('Lista +100');
        expect(html).toContain(copy.reasonRubroUnused);
        expect(html).toContain(copy.cta);
        expect(html).toContain(`https://hospeda.test/${locale}/mi-cuenta/complementos/`);
        expect(html).not.toContain('{{');
    });

    it('names a pack with a listing and one without it differently', () => {
        // Act
        const copy = resolveRedundantAddonsMailCopy({ locale: 'es', items });

        // Assert
        expect(copy.items).toEqual([
            'Eventos +5 en La Barra: tu plan ya incluye esto',
            'Lista +100: tu rubro no usa esto'
        ]);
    });

    it('rejects a payload with no packs', async () => {
        const render = buildOutboxSenderRender({
            siteUrl: 'https://hospeda.test',
            readListingNames: async () => new Map()
        });
        await expect(render({ row: row({ locale: 'es', items: [] }) })).rejects.toThrow(TypeError);
    });
});
