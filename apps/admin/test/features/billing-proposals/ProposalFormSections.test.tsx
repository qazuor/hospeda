import type { CommercialProposalOptions } from '@repo/schemas';
import { VerticalEnum } from '@repo/schemas';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ProposalItemsSection } from '@/features/billing-proposals/components/builder/ProposalItemsSection';
import { ProposalPriceSection } from '@/features/billing-proposals/components/builder/ProposalPriceSection';
import { ProposalRecipientSection } from '@/features/billing-proposals/components/builder/ProposalRecipientSection';
import { ProposalTermsSection } from '@/features/billing-proposals/components/builder/ProposalTermsSection';
import {
    createEmptyProposalForm,
    type ProposalForm
} from '@/features/billing-proposals/lib/proposal-form';

vi.mock('@/components/entity-form/fields/entity-selects/UserSelectField', () => ({
    UserSelectField: ({ onChange }: { onChange: (value: string | undefined) => void }) => (
        <button
            type="button"
            onClick={() => onChange('11111111-1111-4111-8111-111111111111')}
        >
            linked-user
        </button>
    )
}));

const options: CommercialProposalOptions = {
    verticals: [
        {
            vertical: VerticalEnum.PARTNER,
            plans: [],
            entitlements: [],
            limits: [],
            complements: []
        }
    ],
    cardAmountBounds: { floorMinor: 100_00, ceilingMinor: 10_000_00 }
};

const initialForm = (): ProposalForm => ({
    ...createEmptyProposalForm({
        options,
        defaults: { validityDays: 30, conditionsText: 'Current' }
    }),
    recipientName: 'Client',
    recipientEmail: 'client@example.com'
});

function SectionsHarness({ initial = initialForm() }: { readonly initial?: ProposalForm }) {
    const [form, setForm] = useState(initial);
    return (
        <>
            <ProposalRecipientSection
                form={form}
                onChange={setForm}
            />
            <ProposalItemsSection
                form={form}
                onChange={setForm}
            />
            <ProposalPriceSection
                form={form}
                options={options}
                onChange={setForm}
            />
            <ProposalTermsSection
                form={form}
                currentConditionsText="New current conditions"
                onChange={setForm}
            />
            <div data-testid="form-state">{JSON.stringify(form)}</div>
        </>
    );
}

describe('proposal form sections (HOS-3303)', () => {
    it('rejects non-WinAnsi text next to the field', async () => {
        const user = userEvent.setup({ delay: null });
        render(<SectionsHarness />);
        const name = screen.getByLabelText('admin-commercial-proposals.builder.recipient.name');
        await user.clear(name);
        await user.type(name, 'Client 😀');

        expect(name).toHaveAttribute('aria-invalid', 'true');
        expect(
            screen.getByText('admin-commercial-proposals.builder.validation.printable')
        ).toBeInTheDocument();
    });

    it('caps items at 20 and reorders them with keyboard-operable buttons', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <SectionsHarness
                initial={{
                    ...initialForm(),
                    items: Array.from({ length: 20 }, (_, index) => `Item ${index + 1}`)
                }}
            />
        );

        expect(
            screen.getByRole('button', { name: 'admin-commercial-proposals.builder.items.add' })
        ).toBeDisabled();
        const secondMoveUp = screen.getAllByRole('button', { name: /builder.items.moveUp/ })[1];
        secondMoveUp?.focus();
        await user.keyboard('{Enter}');

        const state = screen.getByTestId('form-state').textContent ?? '';
        expect(state.indexOf('Item 2')).toBeLessThan(state.indexOf('Item 1'));
    });

    it('shows a non-blocking warning for a card amount outside provider bounds', () => {
        render(
            <SectionsHarness initial={{ ...initialForm(), amount: '50', paymentMethod: 'CARD' }} />
        );
        expect(screen.getByRole('status')).toHaveTextContent(
            'admin-commercial-proposals.builder.price.cardBoundsWarning'
        );
        expect(
            screen.getByLabelText('admin-commercial-proposals.builder.price.amount')
        ).toHaveValue('50');
    });

    it('keeps conditions read-only until current conditions are explicitly selected', () => {
        render(
            <SectionsHarness
                initial={{
                    ...initialForm(),
                    conditionsText: 'Saved conditions',
                    conditions: 'keep'
                }}
            />
        );
        expect(
            screen.getByLabelText('admin-commercial-proposals.builder.terms.conditions')
        ).toHaveAttribute('readonly');

        fireEvent.click(
            screen.getByRole('button', {
                name: 'admin-commercial-proposals.builder.terms.useCurrent'
            })
        );

        expect(
            screen.getByLabelText('admin-commercial-proposals.builder.terms.conditions')
        ).toHaveValue('New current conditions');
        expect(screen.getByTestId('form-state')).toHaveTextContent('"conditions":"current"');
    });

    it('allows recipient data without linking an account', () => {
        render(<SectionsHarness />);
        expect(screen.getByTestId('form-state')).toHaveTextContent('"linkedUserId":null');
        expect(
            screen.getByText('admin-commercial-proposals.builder.recipient.accountOptionalHelp')
        ).toBeInTheDocument();
    });
});
