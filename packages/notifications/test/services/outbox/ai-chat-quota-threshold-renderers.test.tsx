import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NOTIFICATION_CATEGORY_MAP } from '../../../src/config/notification-categories.js';
import { resolvePlansPricingUrl } from '../../../src/services/outbox/account-listing-paths.js';
import { createAiChatQuotaThresholdRenderers } from '../../../src/services/outbox/ai-chat-quota-threshold-renderers.js';
import { createOutboxOptOutReader } from '../../../src/services/outbox/email-outbox-delivery.service.js';
import { PreferenceService } from '../../../src/services/preference.service.js';
import { NotificationCategory, NotificationType } from '../../../src/types/notification.types.js';
import { buildAiQuotaThresholdSubject } from '../../../src/utils/subject-builder.js';
import { row } from './outbox-batch.harness.js';

const TEMPLATE = NotificationType.AI_CHAT_QUOTA_THRESHOLD;
const renderers = createAiChatQuotaThresholdRenderers({ siteUrl: 'https://hospeda.test' });

function payload(overrides: Record<string, unknown> = {}) {
    return {
        vertical: 'accommodation',
        threshold: 80,
        used: 40,
        limit: 50,
        resetsAt: '2026-12-01T03:00:00.000Z',
        monthLabel: '2026-11-01',
        ...overrides
    };
}

async function render(overrides: Record<string, unknown> = {}) {
    const result = await renderers[TEMPLATE]!({
        row: row({ template: TEMPLATE, payload: payload(overrides) })
    });
    return { subject: result.subject, html: renderToStaticMarkup(result.react) };
}

describe('AI chat quota threshold renderer', () => {
    it('registers exactly the NotificationType template id', () => {
        expect(Object.keys(renderers)).toEqual(['ai_chat_quota_threshold']);
    });

    it.each([
        ['accommodation', 'alojamiento', '/es/planes/anfitriones/precios/'],
        ['venue', 'local', '/es/planes/comer-y-salir/precios/'],
        ['experience', 'experiencia', '/es/planes/experiencias/precios/']
    ] as const)('renders 80 for %s', async (vertical, noun, path) => {
        const { subject, html } = await render({ vertical, threshold: 80 });
        expect(subject).toBe(`Tu ${noun} ya usó el 80% de sus consultas de IA del mes`);
        expect(html).toContain('mes calendario');
        expect(html).toContain('40 de 50');
        // Tourists spend the quota on the owner's listings, so the owner never "used" it.
        expect(html).toContain('los turistas hicieron');
        expect(html).not.toContain('usaste');
        expect(html).not.toContain('viajeros');
        expect(html).toContain('1 de diciembre de 2026');
        expect(html).toContain(`https://hospeda.test${path}`);
        expect(html).not.toContain('Consultar, ');
        expect(html).not.toContain('no pueden usar el chat');
    });

    it.each([
        ['accommodation', 'alojamiento'],
        ['venue', 'local'],
        ['experience', 'experiencia']
    ] as const)('renders 100 for %s and says tourists can still write via Consultar', async (vertical, noun) => {
        const { subject, html } = await render({ vertical, threshold: 100, used: 50 });
        expect(subject).toBe(`Tu ${noun} agotó sus consultas de IA del mes`);
        expect(html).toContain('50 de 50');
        expect(html).toContain('botón Consultar');
        expect(html).toContain('los turistas no pueden usar el chat');
        expect(html).not.toContain('viajeros');
        expect(html).toContain('mes calendario');
    });

    it('states the reset date in Argentina time, not the UTC day', async () => {
        // 2026-12-01T02:00Z is still 30 November in Argentina
        const { html } = await render({ resetsAt: '2026-12-01T02:00:00.000Z' });
        expect(html).toContain('30 de noviembre de 2026');
    });

    it.each([
        ['an unknown vertical', { vertical: 'tourist' }],
        ['a threshold other than 80 or 100', { threshold: 90 }],
        ['a zero limit', { limit: 0 }],
        ['a non-ISO reset instant', { resetsAt: 'tomorrow' }]
    ])('refuses %s', async (_name, overrides) => {
        await expect(render(overrides)).rejects.toThrow(TypeError);
    });
});

describe('AI chat quota threshold category', () => {
    it('is TRANSACTIONAL', () => {
        expect(NOTIFICATION_CATEGORY_MAP[TEMPLATE]).toBe(NotificationCategory.TRANSACTIONAL);
    });

    it('is still sent to an owner who opted out of reminders', async () => {
        // Arrange: reminders are off; the real PreferenceService decides
        const preferenceService = new PreferenceService({} as never);
        const getPreferences = vi.spyOn(preferenceService, 'getPreferences').mockResolvedValue({
            emailEnabled: true,
            disabledCategories: [NotificationCategory.REMINDER],
            disabledTypes: []
        } as never);
        const read = createOutboxOptOutReader({ preferenceService });

        // Act
        const optedOut = await read({ userId: 'owner-1', template: TEMPLATE });
        const reminderOptedOut = await read({
            userId: 'owner-1',
            template: NotificationType.TRIAL_ENDING_5D
        });

        // Assert
        expect(optedOut).toBe(false);
        expect(reminderOptedOut).toBe(true);
        expect(getPreferences).toHaveBeenCalled();
    });
});

describe('quota subject and plans url helpers', () => {
    it('falls back to a neutral noun for an unknown vertical', () => {
        expect(buildAiQuotaThresholdSubject({ threshold: 100, vertical: 'x' })).toBe(
            'Tu ficha agotó sus consultas de IA del mes'
        );
    });

    it('returns null for a domain without a pricing page', () => {
        expect(
            resolvePlansPricingUrl({ siteUrl: 'https://a.test', vertical: 'partner' })
        ).toBeNull();
        expect(resolvePlansPricingUrl({ siteUrl: 'https://a.test/', vertical: 'tourist' })).toBe(
            'https://a.test/es/planes/turistas/precios/'
        );
    });
});
