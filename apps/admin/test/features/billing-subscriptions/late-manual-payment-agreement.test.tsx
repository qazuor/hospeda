/** HOS-3412: the MP4 confirmation of an agreement payer lists what returns on each line. */

import type { LateManualPaymentPreviewResponse } from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LateManualPaymentPreview } from '@/features/billing-subscriptions/components/LateManualPaymentPreview';

vi.mock('@/lib/format-helpers', () => ({
    formatDateWithTime: ({ date }: { date: string }) => date.slice(0, 10)
}));

const preview: LateManualPaymentPreviewResponse = {
    subscriptionId: '11111111-1111-4111-8111-111111111111',
    manualPaymentId: '22222222-2222-4222-8222-222222222222',
    periodStart: '2027-04-01T03:13:00.000Z',
    reimputedPeriodStart: '2027-04-12T15:00:00.000Z',
    nextChargeAt: '2027-05-01T03:00:00.000Z',
    effect: 'S7',
    periodCase: 'REIMPUTED',
    nextChargeOverdue: false,
    lines: [
        { vertical: 'venue', planName: 'Venue plan', returns: { kind: 'NONE', vertical: 'venue' } },
        {
            vertical: 'partner',
            planName: 'Partner plan',
            returns: { kind: 'PARTNER', partner: null, outcome: 'NO_PARTNER' }
        }
    ]
};

describe('LateManualPaymentPreview of an agreement', () => {
    it('renders one block per line, with no add-on effects', () => {
        render(
            <LateManualPaymentPreview
                preview={preview}
                locale="es"
                t={(key) => key}
            />
        );

        expect(screen.getAllByTestId('late-manual-payment-line')).toHaveLength(2);
        expect(screen.getByText('Venue plan')).toBeInTheDocument();
        expect(screen.getByText('Partner plan')).toBeInTheDocument();
        expect(screen.queryByTestId('late-manual-payment-effects')).toBeNull();
    });
});
