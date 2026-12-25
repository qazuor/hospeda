/**
 * HOS-3020: the admin-wide spend notice and the settings mapping.
 *
 * `useTranslations` is mocked globally (test/setup.tsx): `t: (key) => key`.
 */
import type { WhatsAppSpendStatus } from '@repo/schemas';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../hooks', () => ({ useWhatsAppSpendQuery: vi.fn() }));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
    Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>
}));

import { useHasPermission } from '@/hooks/use-user-permissions';
import { formValuesToSettings, settingsToFormValues } from '../../form-values';
import { inputToMicro, microToInput } from '../../format';
import { useWhatsAppSpendQuery } from '../../hooks';
import { WhatsAppSpendBanner } from '../WhatsAppSpendBanner';

const mockQuery = vi.mocked(useWhatsAppSpendQuery);
const mockPermission = vi.mocked(useHasPermission);

const STATUS: WhatsAppSpendStatus = {
    month: '2026-12',
    estimatedSpendMicroUsd: 6_000_000,
    billableMessages: 100,
    unpricedMessages: 0,
    categories: [],
    thresholdsMicroUsd: [5_000_000],
    alerts: [
        {
            thresholdMicroUsd: 5_000_000,
            spendMicroUsd: 5_000_000,
            unpricedMessages: 0,
            triggeredAt: '2026-12-09T10:00:00.000Z',
            emailSentAt: null
        }
    ]
};

function arrange({ allowed = true, data = STATUS } = {}) {
    mockPermission.mockReturnValue(allowed);
    mockQuery.mockReturnValue({ data } as ReturnType<typeof useWhatsAppSpendQuery>);
    return render(<WhatsAppSpendBanner />);
}

describe('WhatsAppSpendBanner', () => {
    afterEach(() => {
        cleanup();
        sessionStorage.clear();
    });

    it('shows when a threshold fired and links to the page', () => {
        arrange();

        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('link')).toHaveAttribute('href', '/ai/whatsapp-spend');
    });

    it('shows nothing without alerts', () => {
        arrange({ data: { ...STATUS, alerts: [] } });

        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows nothing without the permission, and does not ask the API', () => {
        arrange({ allowed: false });

        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(mockQuery).toHaveBeenLastCalledWith({ enabled: false });
    });

    it('stays closed after closing, and a higher alert brings it back', () => {
        const view = arrange();
        fireEvent.click(screen.getByRole('button'));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        view.unmount();

        const [first] = STATUS.alerts;
        arrange({
            data: {
                ...STATUS,
                alerts: [...STATUS.alerts, { ...first!, thresholdMicroUsd: 10_000_000 }]
            }
        });

        expect(screen.getByRole('alert')).toBeInTheDocument();
    });
});

describe('typed USD amounts', () => {
    it.each([
        '1,000',
        '1,5',
        '0,026',
        '1.000',
        '12.500',
        '1.000.000',
        '1 000',
        '-1',
        '1e3'
    ])('rejects %s instead of guessing', (text) => {
        expect(inputToMicro(text)).toBeNull();
    });

    it.each([
        ['1000', 1_000_000_000],
        ['1.5', 1_500_000],
        ['0.026', 26_000],
        ['1.6250', 1_625_000]
    ])('reads %s', (text, micro) => {
        expect(inputToMicro(text)).toBe(micro);
    });

    it.each([26_000, 1_625_000, 5_000_000])('shows %s as a value it accepts back', (micro) => {
        expect(inputToMicro(microToInput(micro))).toBe(micro);
    });
});

describe('spend settings form mapping', () => {
    const stored = {
        thresholdsMicroUsd: [5_000_000, 10_000_000],
        pricesMicroUsd: { utility: 26_000, brand_new: 7 },
        recipients: ['owner@example.com']
    };

    it('round-trips a stored setting, keeping prices the form does not show', () => {
        const result = formValuesToSettings({ values: settingsToFormValues(stored), stored });

        expect(result).toEqual({ ok: true, settings: stored });
    });

    it('accepts point decimals and drops an emptied price', () => {
        const values = settingsToFormValues(stored);
        const result = formValuesToSettings({
            values: {
                ...values,
                thresholds: '2.5',
                prices: { ...values.prices, utility: '' }
            },
            stored
        });

        expect(result).toMatchObject({
            ok: true,
            settings: { thresholdsMicroUsd: [2_500_000], pricesMicroUsd: { brand_new: 7 } }
        });
    });

    it.each([
        ['thresholds', { thresholds: '' }],
        ['thresholds', { thresholds: 'abc' }],
        ['thresholds', { thresholds: '1,000' }],
        ['thresholds', { thresholds: '1.000' }],
        ['thresholds', { thresholds: '1 500' }],
        ['recipients', { recipients: 'not-an-email' }]
    ])('names the invalid field %s', (field, patch) => {
        const result = formValuesToSettings({
            values: { ...settingsToFormValues(stored), ...patch },
            stored
        });

        expect(result).toEqual({ ok: false, field });
    });
});
