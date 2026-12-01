import { describe, expect, it } from 'vitest';
import { AnalyticsEventSchemas, AnalyticsEvents } from '../src/catalog.js';

describe('ai quota analytics events (HOS-2674)', () => {
    it('registers the upsell click event and accepts both quota kinds', () => {
        const name = AnalyticsEvents.aiQuotaCounterUpsellClicked;

        expect(name).toBe('ai_quota_counter_upsell_clicked');
        for (const kind of ['chat', 'search'] as const) {
            const payload = { kind, locale: 'es' };
            expect(AnalyticsEventSchemas[name].parse(payload)).toEqual(payload);
        }
    });

    it.each([
        { kind: 'text_improve' },
        { locale: 'p' }
    ])('rejects the upsell payload %j', (invalid) => {
        const result = AnalyticsEventSchemas[AnalyticsEvents.aiQuotaCounterUpsellClicked].safeParse(
            {
                kind: 'chat',
                locale: 'es',
                ...invalid
            }
        );

        expect(result.success).toBe(false);
    });

    it('registers the owner-limit consult click event', () => {
        const name = AnalyticsEvents.aiChatOwnerLimitConsultClicked;
        const payload = { listing_id: 'listing-1', vertical: 'venue', locale: 'pt' };

        expect(name).toBe('ai_chat_owner_limit_consult_clicked');
        expect(AnalyticsEventSchemas[name].parse(payload)).toEqual(payload);
    });

    it.each([
        { vertical: 'partner' },
        { listing_id: '' }
    ])('rejects the consult payload %j', (invalid) => {
        const result = AnalyticsEventSchemas[
            AnalyticsEvents.aiChatOwnerLimitConsultClicked
        ].safeParse({ listing_id: 'listing-1', vertical: 'venue', locale: 'es', ...invalid });

        expect(result.success).toBe(false);
    });
});
