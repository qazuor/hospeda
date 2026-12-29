/**
 * @file owner-widgets-collapsed.test.tsx
 * @description The owner widgets of «Mis locales» show their key figure and keep the
 * day-by-day detail closed until the owner asks for it.
 */

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ListingInquiryStats } from '@/components/host/ListingInquiryStats.client';
import { ListingEngagementPanel } from '@/components/listing/engagement/ListingEngagementPanel.client';
import { VenueListingStatsPanel } from '@/components/venue/VenueListingStatsPanel.client';

const api = vi.hoisted(() => ({
    getVenueStats: vi.fn(),
    getEngagementStats: vi.fn(),
    getResponseRate: vi.fn(),
    getInquiryTrend: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    listingAnalyticsApi: api,
    hostAnalyticsApi: api
}));
vi.mock('@/components/host/InquiryTrendWidget.client', () => ({
    InquiryTrendWidget: () => <div data-testid="trend" />
}));
vi.mock('@/components/host/ResponseRateWidget.client', () => ({
    ResponseRateWidget: () => null
}));

const listings = [{ id: 'l1', name: 'La Vaca Atada' }];
const day = { date: '2026-12-01', total: 7 };

describe('owner widgets start collapsed', () => {
    it('keeps the daily views of the venue metrics closed, with the total visible', async () => {
        api.getVenueStats.mockResolvedValue({
            ok: true,
            data: { views: { total: 383 }, dailyViews: [day] }
        });

        render(
            <VenueListingStatsPanel
                locale="es"
                listings={listings}
                unlockingPlanName="Pro"
            />
        );

        const bars = await screen.findByTestId('venue-stats-daily-views');
        expect(bars.closest('details')).not.toHaveAttribute('open');
        expect(screen.getByText('383').closest('details')).toBeNull();
    });

    it('puts both figures of contacts and favorites on the closed trigger', async () => {
        api.getEngagementStats.mockResolvedValue({
            ok: true,
            data: {
                engagement: {
                    clicks: { total: 110, byKind: {}, daily: [], measuredSince: null },
                    favorites: { activeSaves: 4, periodSaves: 0, measuredSince: null }
                }
            }
        });

        render(
            <ListingEngagementPanel
                locale="es"
                vertical="venue"
                listings={listings}
                pricingPath="planes"
            />
        );

        const summary = await screen.findByText('110 toques en total · 4 guardados ahora');
        expect(summary.closest('details')).not.toHaveAttribute('open');
    });

    it('puts the number of enquiries on the closed trigger of the messages block', async () => {
        api.getResponseRate.mockResolvedValue({ ok: true, data: {} });
        api.getInquiryTrend.mockResolvedValue({
            ok: true,
            data: { months: [{ count: 2 }, { count: 3 }] }
        });

        render(
            <ListingInquiryStats
                locale="es"
                vertical="venue"
                listings={listings}
            />
        );

        const summary = await screen.findByText('5 consultas en 6 meses');
        expect(summary.closest('details')).not.toHaveAttribute('open');
    });
});
