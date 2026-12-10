// @vitest-environment jsdom
/**
 * CloudinaryUsagePanel tests (HOS-2952).
 *
 * `useTranslations` is mocked globally (test/setup.tsx): `t: (key) => key`, so the
 * assertions read translation keys. The query hook is mocked per test.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CloudinaryUsageStatus } from '../../types';

vi.mock('../../hooks', () => ({
    useCloudinaryUsageQuery: vi.fn()
}));

import { useCloudinaryUsageQuery } from '../../hooks';
import { CloudinaryUsagePanel } from '../CloudinaryUsagePanel';

const mockQuery = vi.mocked(useCloudinaryUsageQuery);

function mockState(state: {
    data?: CloudinaryUsageStatus;
    isLoading?: boolean;
    isError?: boolean;
}) {
    mockQuery.mockReturnValue({
        data: state.data,
        isLoading: state.isLoading ?? false,
        isError: state.isError ?? false
    } as ReturnType<typeof useCloudinaryUsageQuery>);
}

const ALERT_STATUS: CloudinaryUsageStatus = {
    thresholdPercent: 10,
    evaluatedThresholdPercent: 10,
    alertState: 'alert',
    reading: {
        creditsUsed: 4.24,
        creditsLimit: 25,
        usedPercent: 16.96,
        plan: 'Free',
        providerUpdatedAt: '2026-12-08',
        cloudName: 'hospeda'
    },
    checkedAt: '2026-12-10T11:17:00.000Z',
    lastAlertEmailAt: '2026-12-10T11:17:05.000Z',
    lastRun: { status: 'success', startedAt: '2026-12-10T11:17:00.000Z', errorMessage: null }
};

describe('CloudinaryUsagePanel', () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it('shows the usage percentage, plan, cloud name and the alert badge', () => {
        mockState({ data: ALERT_STATUS });

        render(<CloudinaryUsagePanel />);

        expect(screen.getByTestId('cloudinary-used-percent')).toHaveTextContent('16.96 %');
        expect(screen.getByTestId('cloudinary-alert-state')).toHaveTextContent(
            'admin-pages.cloudinaryUsage.alertState.alert'
        );
        expect(screen.getByText('Free')).toBeInTheDocument();
        expect(screen.getByText('hospeda')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('flags a failed run newer than the reading, with its error', () => {
        mockState({
            data: {
                ...ALERT_STATUS,
                alertState: 'ok',
                lastRun: {
                    status: 'failed',
                    startedAt: '2026-12-10T12:17:00.000Z',
                    errorMessage: 'Cloudinary usage check failed: down'
                }
            }
        });

        render(<CloudinaryUsagePanel />);

        expect(screen.getByRole('alert')).toHaveTextContent('Cloudinary usage check failed: down');
        expect(screen.getByTestId('cloudinary-alert-state')).toHaveTextContent(
            'admin-pages.cloudinaryUsage.alertState.ok'
        );
    });

    it('shows the email-not-delivered notice, not the failed-check alert, on a partial run', () => {
        mockState({
            data: {
                ...ALERT_STATUS,
                lastRun: {
                    status: 'partial',
                    startedAt: '2026-12-10T12:17:00.000Z',
                    errorMessage: null
                }
            }
        });

        render(<CloudinaryUsagePanel />);

        expect(screen.getByTestId('cloudinary-email-not-delivered')).toHaveTextContent(
            'admin-pages.cloudinaryUsage.emailNotDelivered'
        );
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows neither notice after a successful run', () => {
        mockState({ data: ALERT_STATUS });

        render(<CloudinaryUsagePanel />);

        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByTestId('cloudinary-email-not-delivered')).not.toBeInTheDocument();
    });

    it('shows the empty state before the first reading', () => {
        mockState({
            data: {
                ...ALERT_STATUS,
                alertState: 'unknown',
                reading: null,
                checkedAt: null,
                lastAlertEmailAt: null,
                lastRun: null,
                evaluatedThresholdPercent: null
            }
        });

        render(<CloudinaryUsagePanel />);

        expect(screen.getByText('admin-pages.cloudinaryUsage.empty')).toBeInTheDocument();
        expect(screen.queryByTestId('cloudinary-used-percent')).not.toBeInTheDocument();
    });

    it('shows the load error', () => {
        mockState({ isError: true });

        render(<CloudinaryUsagePanel />);

        expect(screen.getByRole('alert')).toHaveTextContent(
            'admin-pages.cloudinaryUsage.loadError'
        );
    });
});
