import { describe, expect, it, vi } from 'vitest';
import {
    _resetCampaignRouteSingletons,
    getDefaultScheduleService,
    getDeliveryUnavailableMessage
} from '../../../src/routes/newsletter/admin/_singletons';

vi.unmock('@repo/db');

it('caches the schedule service and clears it with the newsletter test seam', () => {
    _resetCampaignRouteSingletons();
    const service = getDefaultScheduleService();
    expect(getDefaultScheduleService()).toBe(service);
    _resetCampaignRouteSingletons();
    expect(getDefaultScheduleService()).not.toBe(service);
    _resetCampaignRouteSingletons();
});

describe('getDeliveryUnavailableMessage', () => {
    it('identifies the missing email API key before the Redis queue', () => {
        expect(getDeliveryUnavailableMessage({ emailApiKeyConfigured: false })).toContain(
            'HOSPEDA_EMAIL_API_KEY missing'
        );
    });

    it('reports Redis when the email API key is configured', () => {
        expect(getDeliveryUnavailableMessage({ emailApiKeyConfigured: true })).toContain(
            'Redis not configured'
        );
    });
});
