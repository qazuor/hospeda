import type { EmailOutboxRow } from '@repo/db';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildOutboxSenderRender } from '../../src/cron/jobs/email-outbox-sender.job.js';
import { resolveTrialLapsedPacksMailCopy } from '../../src/utils/billing-trial-lapsed-packs-mail-copy.js';

function row(payload: Record<string, unknown>): EmailOutboxRow {
    return {
        id: 'outbox-trial-lapsed-packs',
        recipientUserId: 'user-1',
        recipientEmail: 'owner@example.test',
        template: 'billing.trial-lapsed-packs-cancelled',
        channel: 'email',
        payload,
        sendAfter: null,
        status: 'processing',
        dedupKey: 'trial-lapsed-packs',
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

const packs = [
    { addonInstanceId: 'i1', addonSlug: 'visibility-boost-7d', addonName: 'Stored name' },
    { addonInstanceId: 'i2', addonSlug: 'not-in-the-catalog', addonName: 'Pack legado' }
];

describe('HOS-3206 trial-lapsed packs mail', () => {
    it.each([
        ['es', 'Cancelamos tus packs porque terminó tu prueba', 'no se reintegra'],
        ['en', 'We cancelled your packs because your trial ended', 'is not refunded'],
        ['pt', 'Cancelamos seus packs porque seu teste terminou', 'não é reembolsada']
    ] as const)('renders the %s mail through the production sender, in the owner locale', async (locale, subject, noRefund) => {
        // Arrange
        const render = buildOutboxSenderRender({
            siteUrl: 'https://hospeda.test',
            readListingNames: async () => new Map()
        });

        // Act
        const result = await render({ row: row({ locale, vertical: 'venue', packs }) });
        const html = renderToStaticMarkup(result.react);

        // Assert
        expect(result.subject).toBe(subject);
        expect(html).toContain(noRefund);
        expect(html).toContain('Pack legado');
        expect(html).toContain(`https://hospeda.test/${locale}/mi-cuenta/suscripcion/`);
    });

    it('names a pack by its localized catalog name, falling back to the stored name', () => {
        const copy = resolveTrialLapsedPacksMailCopy({
            locale: 'en',
            vertical: 'venue',
            packs: [
                { addonSlug: 'not-in-the-catalog', addonName: 'Stored name' },
                { addonSlug: 'also-missing', addonName: 'Other' }
            ]
        });
        expect(copy.paragraphs[0]).toContain('Stored name, Other');
    });

    it('rejects a payload with no packs', async () => {
        const render = buildOutboxSenderRender({
            siteUrl: 'https://hospeda.test',
            readListingNames: async () => new Map()
        });
        await expect(
            render({ row: row({ locale: 'es', vertical: 'venue', packs: [] }) })
        ).rejects.toThrow();
    });
});
