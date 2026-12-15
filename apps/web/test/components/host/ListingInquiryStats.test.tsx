/**
 * @file ListingInquiryStats.test.tsx
 * @description The venue/experience owner portal reads the inquiry metrics of
 * ONE listing, scoped by vertical (HOS-2186).
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('recharts', () => ({
    ResponsiveContainer: ({ children }: { readonly children: React.ReactNode }) => children,
    BarChart: () => null,
    Bar: () => null,
    LineChart: () => null,
    Line: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
    Legend: () => null
}));

const mockGetResponseRate = vi.fn();
const mockGetInquiryTrend = vi.fn();

vi.mock('@/lib/api/endpoints-protected', () => ({
    get hostAnalyticsApi() {
        return { getResponseRate: mockGetResponseRate, getInquiryTrend: mockGetInquiryTrend };
    }
}));

import { ListingInquiryStats } from '../../../src/components/host/ListingInquiryStats.client';

const LISTINGS = [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Bar Uno' },
    { id: '22222222-2222-4222-8222-222222222222', name: 'Bar Dos' }
] as const;

describe('ListingInquiryStats', () => {
    beforeEach(() => {
        mockGetResponseRate.mockResolvedValue({
            ok: true,
            data: { responseRatePct: 80, avgResponseTimeMinutes: 30 }
        });
        mockGetInquiryTrend.mockResolvedValue({ ok: true, data: { months: [] } });
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    it('requests both metrics for the first listing, scoped by vertical', async () => {
        // Arrange & Act
        render(
            <ListingInquiryStats
                listings={LISTINGS}
                locale="es"
                vertical="venue"
            />
        );

        // Assert
        await waitFor(() => expect(mockGetResponseRate).toHaveBeenCalledTimes(1));
        expect(mockGetResponseRate).toHaveBeenCalledWith({
            listingId: LISTINGS[0].id,
            vertical: 'venue'
        });
        expect(mockGetInquiryTrend).toHaveBeenCalledWith({
            listingId: LISTINGS[0].id,
            vertical: 'venue'
        });
    });

    it('re-reads the metrics when the owner picks another listing', async () => {
        // Arrange
        render(
            <ListingInquiryStats
                listings={LISTINGS}
                locale="es"
                vertical="experience"
            />
        );
        await waitFor(() => expect(mockGetResponseRate).toHaveBeenCalledTimes(1));

        // Act
        fireEvent.change(screen.getByRole('combobox'), { target: { value: LISTINGS[1].id } });

        // Assert
        await waitFor(() =>
            expect(mockGetResponseRate).toHaveBeenLastCalledWith({
                listingId: LISTINGS[1].id,
                vertical: 'experience'
            })
        );
    });

    it('renders nothing when the API refuses the plan gate', async () => {
        // Arrange
        mockGetResponseRate.mockResolvedValue({
            ok: false,
            error: { code: 'ENTITLEMENT_REQUIRED', message: 'locked' }
        });

        // Act
        const { container } = render(
            <ListingInquiryStats
                listings={LISTINGS}
                locale="es"
                vertical="venue"
            />
        );

        // Assert
        await waitFor(() => expect(mockGetResponseRate).toHaveBeenCalled());
        await waitFor(() => expect(container.querySelector('select')).toBeNull());
    });
});
