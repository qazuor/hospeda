/** The builder takes the totals an agreement can store: whole pesos (HOS-2211). */

import type { CommercialProposalDetail } from '@repo/schemas';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MAX_AGREEMENT_AMOUNT_MINOR } from '@/features/billing-agreements/lib/agreement-amount';
import { ProposalPriceSection } from '@/features/billing-proposals/components/builder/ProposalPriceSection';
import {
    createEmptyProposalForm,
    getProposalFormBlockers
} from '@/features/billing-proposals/lib/proposal-form';
import { proposalFormFromDetail } from '@/features/billing-proposals/lib/proposal-form-mapping';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');

const options = {
    verticals: [],
    cardAmountBounds: { floorMinor: 100_00, ceilingMinor: 1_000_000_00 }
} as never;

const stored = (amountMinor: number) =>
    proposalFormFromDetail({
        detail: {
            linkedUserId: null,
            versions: [
                {
                    versionNumber: 1,
                    status: 'DRAFT',
                    recipientName: 'Ana',
                    recipientEmail: 'ana@example.com',
                    recipientCompany: null,
                    locale: 'es',
                    content: { lines: [], items: [] },
                    amountMinor,
                    cycle: 'monthly',
                    paymentMethod: 'MANUAL',
                    validityDays: 30,
                    conditionsText: ''
                }
            ]
        } as unknown as CommercialProposalDetail,
        options
    });
const blocked = (amount: string) =>
    getProposalFormBlockers({
        form: { ...stored(100), amount, paymentMethod: 'MANUAL' }
    }).includes('amount');

describe('proposal total', () => {
    it.each(['1234,56', '12.34', '0', '1.000'])('should refuse %s', (amount) => {
        expect(blocked(amount)).toBe(true);
    });

    it('should stop at the largest amount an agreement stores, also paid by hand', () => {
        const max = MAX_AGREEMENT_AMOUNT_MINOR / 100;
        expect(blocked(String(max))).toBe(false);
        expect(blocked(String(max + 1))).toBe(true);
    });

    it('should open whole pesos without decimals and cents as stored, never rounded', () => {
        expect(stored(150000).amount).toBe('1500');
        expect(stored(150050).amount).toBe('1500.50');
        expect(getProposalFormBlockers({ form: stored(150005) })).toContain('amount');
        expect(stored(150005).amount).toBe('1500.05');
    });

    it('should show the reason under the field of an old draft with cents', () => {
        renderWithProviders(
            <ProposalPriceSection
                form={stored(150050)}
                options={options}
                onChange={vi.fn()}
            />
        );
        expect(screen.getByLabelText('Total en pesos')).toHaveAttribute('aria-invalid', 'true');
        expect(screen.getByText(/en pesos enteros, sin centavos/)).toBeVisible();
    });

    it('should leave a new empty form without an error', () => {
        renderWithProviders(
            <ProposalPriceSection
                form={createEmptyProposalForm({
                    options,
                    defaults: { validityDays: 30, conditionsText: '' }
                })}
                options={options}
                onChange={vi.fn()}
            />
        );
        expect(screen.queryByText(/en pesos enteros/)).toBeNull();
    });
});
