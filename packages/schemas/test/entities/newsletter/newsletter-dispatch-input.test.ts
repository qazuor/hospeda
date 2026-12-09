import { describe, expect, it } from 'vitest';
import * as schemas from '../../../src/entities/newsletter/index.js';

describe('newsletter internal service inputs', () => {
    it('shares audience validation without changing override or reference-date semantics', () => {
        const id = '00000000-0000-4000-8000-000000000001';
        const deliveredReferenceAt = new Date('2026-12-08T02:30:00Z');
        expect(schemas.NewsletterAudienceEstimateInputSchema?.parse({ id })).toEqual({ id });
        expect(
            schemas.NewsletterAudienceEstimateInputSchema.parse({ id, ignoreSoftCap: false })
        ).toEqual({ id, ignoreSoftCap: false });
        expect(
            schemas.NewsletterEligibleAudienceInputSchema.parse({
                localeFilter: 'all',
                excludeScheduleId: id,
                deliveredReferenceAt
            })
        ).toMatchObject({ excludeScheduleId: id, deliveredReferenceAt });
        expect(
            schemas.NewsletterEligibleAudienceInputSchema.safeParse({
                localeFilter: 'all',
                deliveredReferenceAt: '2026-12-08'
            }).success
        ).toBe(false);
    });
    it('shares schedule operation envelopes and keeps dispatch history internal', () => {
        expect(schemas).toHaveProperty('NewsletterScheduleVersionInputSchema');
        expect(schemas).toHaveProperty('NewsletterScheduleRecurrenceInputSchema');
        expect(schemas).toHaveProperty('NewsletterCampaignDispatchInputSchema');
        expect(schemas.SendNewsletterCampaignRequestSchema.safeParse({ history: [] }).success).toBe(
            false
        );
    });
});
