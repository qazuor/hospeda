import { type CommercialProposalOptions, UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ProposalLinesSection } from '@/features/billing-proposals/components/builder/ProposalLinesSection';
import {
    changeBasePlan,
    createEmptyProposalForm,
    type ProposalForm,
    setLimit,
    setQuota
} from '@/features/billing-proposals/lib/proposal-form';

const GOLD = '11111111-1111-4111-8111-111111111111';
const SILVER = '22222222-2222-4222-8222-222222222222';
const PLAN = '33333333-3333-4333-8333-333333333333';
const ADDON = '44444444-4444-4444-8444-444444444444';
const ADDON_VERSION = '55555555-5555-4555-8555-555555555555';

const options: CommercialProposalOptions = {
    verticals: [
        {
            vertical: VerticalEnum.PARTNER,
            plans: [
                {
                    planId: PLAN,
                    planVersionId: GOLD,
                    name: 'Gold',
                    inheritsTouristVip: false,
                    entitlements: [{ key: 'leads', quota: 10 }],
                    limits: [{ key: 'locations', value: 2 }]
                },
                {
                    planId: PLAN,
                    planVersionId: SILVER,
                    name: 'Silver',
                    inheritsTouristVip: false,
                    entitlements: [{ key: 'leads', quota: 5 }],
                    limits: [{ key: 'locations', value: 1 }]
                }
            ],
            entitlements: [{ key: 'leads', label: 'Leads', metered: true }],
            limits: [{ key: 'locations', label: 'Locations' }],
            complements: [
                {
                    addonId: ADDON,
                    addonVersionId: ADDON_VERSION,
                    slug: 'extra',
                    name: 'Extra',
                    scope: 'LISTING',
                    allowsQuantity: true
                }
            ]
        }
    ],
    cardAmountBounds: { floorMinor: 100, ceilingMinor: 10_000_000 }
};

const empty = () =>
    createEmptyProposalForm({ options, defaults: { validityDays: 30, conditionsText: '' } });
const withPlan = () => changeBasePlan({ form: empty(), index: 0, planVersionId: GOLD, options });

function Harness({
    initial = empty(),
    errorPath
}: {
    readonly initial?: ProposalForm;
    readonly errorPath?: string;
}) {
    const [form, setForm] = useState(initial);
    return (
        <>
            <ProposalLinesSection
                form={form}
                options={options}
                errorPath={errorPath}
                onChange={setForm}
            />
            <div data-testid="state">{JSON.stringify(form)}</div>
        </>
    );
}

describe('ProposalLinesSection (HOS-3302)', () => {
    it('completes or removes the suggested Partner line', () => {
        const first = render(<Harness />);
        expect(
            screen.getByText('admin-commercial-proposals.builder.lines.suggested')
        ).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('admin-commercial-proposals.builder.lines.plan'), {
            target: { value: GOLD }
        });
        expect(
            screen.queryByText('admin-commercial-proposals.builder.lines.suggested')
        ).not.toBeInTheDocument();

        first.unmount();
        render(<Harness initial={empty()} />);
        fireEvent.click(
            screen.getByRole('button', { name: 'admin-commercial-proposals.builder.lines.remove' })
        );
        expect(screen.getByTestId('state')).toHaveTextContent('"lines":[]');
    });

    it('marks adjustments and restores plan values', () => {
        render(
            <Harness
                initial={setQuota({ form: withPlan(), index: 0, key: 'leads', quota: 99, options })}
            />
        );
        expect(
            screen.getAllByText('admin-commercial-proposals.builder.lines.changed').length
        ).toBeGreaterThan(0);
        fireEvent.click(screen.getByRole('button', { name: /builder.lines.restore/ }));
        expect(screen.getByTestId('state')).toHaveTextContent('"quota":10');
        expect(
            screen.queryByRole('button', { name: /builder.lines.restore/ })
        ).not.toBeInTheDocument();
    });

    it('confirms before changing a plan with adjustments', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <Harness
                initial={setQuota({ form: withPlan(), index: 0, key: 'leads', quota: 99, options })}
            />
        );
        fireEvent.change(screen.getByLabelText('admin-commercial-proposals.builder.lines.plan'), {
            target: { value: SILVER }
        });
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
        expect(screen.getByTestId('state')).toHaveTextContent(GOLD);
        await user.click(
            screen.getByRole('button', {
                name: 'admin-commercial-proposals.builder.lines.changePlanConfirm'
            })
        );
        expect(screen.getByTestId('state')).toHaveTextContent(SILVER);
        expect(screen.getByTestId('state')).toHaveTextContent('"quota":5');
    });

    it('renders and toggles an unlimited limit explicitly', () => {
        const unlimited = setLimit({
            form: withPlan(),
            index: 0,
            key: 'locations',
            value: UNLIMITED_LIMIT_VALUE,
            options
        });
        render(<Harness initial={unlimited} />);
        expect(
            screen.getByText('admin-commercial-proposals.builder.lines.unlimited')
        ).toBeInTheDocument();
        fireEvent.click(
            screen.getByRole('button', {
                name: 'admin-commercial-proposals.builder.lines.setFinite'
            })
        );
        expect(screen.getByRole('spinbutton', { name: 'Locations' })).toHaveValue(0);
    });

    it('marks and focuses the exact field named by an error path', () => {
        const initial: ProposalForm = {
            ...withPlan(),
            lines: [
                {
                    ...withPlan().lines[0]!,
                    complements: [{ addonVersionId: ADDON_VERSION, quantity: 2 }]
                }
            ]
        };
        render(
            <Harness
                initial={initial}
                errorPath="lines.0.complements.0"
            />
        );
        const quantity = screen.getByLabelText('admin-commercial-proposals.builder.lines.quantity');
        expect(quantity).toHaveAttribute('aria-invalid', 'true');
        expect(quantity).toHaveFocus();
    });
});
