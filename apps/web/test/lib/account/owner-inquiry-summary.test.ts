import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadOwnerInquirySummary } from '@/lib/account/owner-inquiry-summary';
import { hostAnalyticsApi } from '@/lib/api/endpoints-protected';

vi.mock('@/lib/api/endpoints-protected', () => ({
    hostAnalyticsApi: { getResponseRate: vi.fn(), getInquiryTrend: vi.fn() }
}));

const rate = vi.mocked(hostAnalyticsApi.getResponseRate);
const trend = vi.mocked(hostAnalyticsApi.getInquiryTrend);

describe('owner inquiry summary', () => {
    beforeEach(() => {
        vi.resetAllMocks();
    });

    it('reads each vertical separately and suppresses numbers for a locked plan', async () => {
        rate.mockImplementation(async ({ vertical } = { vertical: 'accommodation' }) =>
            vertical === 'venue'
                ? { ok: false, error: { code: 'ENTITLEMENT_REQUIRED', message: 'Locked' } }
                : {
                      ok: true,
                      data: {
                          responseRatePct: vertical === 'experience' ? 25 : 70,
                          avgResponseTimeMinutes: null
                      }
                  }
        );
        trend.mockImplementation(async ({ vertical } = {}) => ({
            ok: true,
            data: { months: [{ month: '2026-12', count: vertical === 'accommodation' ? 4 : 2 }] }
        }));

        const rows = await loadOwnerInquirySummary({
            listings: [
                { vertical: 'accommodation', publicationStatus: null },
                { vertical: 'venue', publicationStatus: null },
                { vertical: 'experience', publicationStatus: null },
                { vertical: 'experience', publicationStatus: null }
            ]
        });

        expect(rows).toEqual([
            { vertical: 'accommodation', status: 'ready', responseRatePct: 70, monthlyCount: 4 },
            { vertical: 'venue', status: 'locked' },
            { vertical: 'experience', status: 'ready', responseRatePct: 25, monthlyCount: 2 }
        ]);
        expect(trend.mock.calls.map(([scope]) => [scope?.vertical, scope?.months])).toEqual([
            ['accommodation', 1],
            ['venue', 1],
            ['experience', 1]
        ]);
    });

    it('shows only the owned vertical and preserves real zeroes', async () => {
        rate.mockResolvedValue({
            ok: true,
            data: { responseRatePct: 0, avgResponseTimeMinutes: null }
        });
        trend.mockResolvedValue({ ok: true, data: { months: [{ month: '2026-12', count: 0 }] } });

        const rows = await loadOwnerInquirySummary({
            listings: [
                { vertical: 'venue', publicationStatus: null },
                { vertical: 'experience', publicationStatus: 'PURGED' }
            ]
        });

        expect(rows).toEqual([
            { vertical: 'venue', status: 'ready', responseRatePct: 0, monthlyCount: 0 }
        ]);
        expect(rate).toHaveBeenCalledTimes(1);
    });
});
