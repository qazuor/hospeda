import {
    CommercialProposalCreateInputSchema,
    CommercialProposalDraftUpdateInputSchema,
    type CommercialProposalOptions,
    UNLIMITED_LIMIT_VALUE,
    VerticalEnum
} from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ProposalLinesSection } from '@/features/billing-proposals/components/builder/ProposalLinesSection';
import {
    addComplement,
    addLine,
    changeBasePlan,
    createEmptyProposalForm,
    getProposalFormBlockers,
    type ProposalForm,
    setLimit
} from '@/features/billing-proposals/lib/proposal-form';
import {
    toDraftInput,
    toDraftUpdateInput
} from '@/features/billing-proposals/lib/proposal-form-mapping';

const GOLD = '11111111-1111-4111-8111-111111111111';
const SILVER = '22222222-2222-4222-8222-222222222222';
const EXTRA = '33333333-3333-4333-8333-333333333333';
const TOURIST = '44444444-4444-4444-8444-444444444444';
const options: CommercialProposalOptions = {
    verticals: [
        {
            vertical: VerticalEnum.PARTNER,
            plans: [
                {
                    planId: GOLD,
                    planVersionId: GOLD,
                    name: 'Gold',
                    inheritsTouristVip: false,
                    entitlements: [{ key: 'leads', quota: 10 }],
                    limits: [{ key: 'locations', value: 2 }]
                },
                {
                    planId: SILVER,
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
                    addonId: EXTRA,
                    addonVersionId: EXTRA,
                    name: 'Extra',
                    slug: 'extra',
                    scope: 'LISTING',
                    allowsQuantity: true
                }
            ]
        },
        {
            vertical: VerticalEnum.TOURIST,
            plans: [
                {
                    planId: TOURIST,
                    planVersionId: TOURIST,
                    name: 'Tourist',
                    inheritsTouristVip: false,
                    entitlements: [],
                    limits: []
                }
            ],
            entitlements: [],
            limits: [],
            complements: []
        }
    ],
    cardAmountBounds: { floorMinor: 1, ceilingMinor: 10000000 }
};

function ready(): ProposalForm {
    const form = createEmptyProposalForm({
        options,
        defaults: { validityDays: 30, conditionsText: 'Saved' }
    });
    return {
        ...addComplement({
            form: changeBasePlan({ form, index: 0, planVersionId: GOLD, options }),
            index: 0,
            addonVersionId: EXTRA,
            options
        }),
        recipientName: 'Client',
        recipientEmail: 'client@example.com',
        amount: '100.00'
    };
}

function mount(initial = ready()) {
    let current = initial;
    function Harness() {
        const [form, onChange] = useState(initial);
        current = form;
        return (
            <ProposalLinesSection
                form={form}
                options={options}
                onChange={onChange}
            />
        );
    }
    render(<Harness />);
    return () => current;
}

function bodies(form: ProposalForm) {
    expect(getProposalFormBlockers({ form })).toEqual([]);
    const create = toDraftInput({ form });
    const update = toDraftUpdateInput({ form, expectedUpdatedAt: '2026-12-01T00:00:00.000Z' });
    expect(CommercialProposalCreateInputSchema.safeParse(create).success).toBe(true);
    expect(CommercialProposalDraftUpdateInputSchema.safeParse(update).success).toBe(true);
    return [create, update];
}

describe('proposal numeric actions replace field state', () => {
    it.each([
        '5',
        ''
    ])('replaces typed "%s" with unlimited and then finite in both bodies', async (text) => {
        const user = userEvent.setup({ delay: null });
        const current = mount();
        await user.clear(screen.getByLabelText('Locations'));
        if (text) await user.type(screen.getByLabelText('Locations'), text);
        await user.click(screen.getByRole('button', { name: /lines.setUnlimited/ }));
        for (const body of bodies(current()))
            expect(body.lines[0]?.limits[0]?.value).toBe(UNLIMITED_LIMIT_VALUE);
        await user.click(screen.getByRole('button', { name: /lines.setFinite/ }));
        expect(screen.getByLabelText('Locations')).toHaveValue(0);
        for (const body of bodies(current())) expect(body.lines[0]?.limits[0]?.value).toBe(0);
    });

    it('removes an invalid line without leaving a blocker or serialized value', async () => {
        const user = userEvent.setup({ delay: null });
        const form = changeBasePlan({
            form: addLine({ form: ready(), vertical: VerticalEnum.TOURIST, options }),
            index: 1,
            planVersionId: TOURIST,
            options
        });
        const current = mount(form);
        await user.clear(screen.getByLabelText('Locations'));
        expect(getProposalFormBlockers({ form: current() })).toContain('lines.0.limits.0.value');
        await user.click(
            screen.getAllByRole('button', {
                name: 'admin-commercial-proposals.builder.lines.remove'
            })[0]!
        );
        for (const body of bodies(current()))
            expect(body.lines.map((line) => line.vertical)).toEqual([VerticalEnum.TOURIST]);
    });

    it('removes an invalid complement without leaving its quantity behind', async () => {
        const user = userEvent.setup({ delay: null });
        const current = mount();
        await user.clear(screen.getByLabelText(/lines.quantity/));
        expect(getProposalFormBlockers({ form: current() })).toContain(
            'lines.0.complements.0.quantity'
        );
        await user.click(screen.getByRole('button', { name: /lines.removeComplement/ }));
        for (const body of bodies(current())) expect(body.lines[0]?.complements).toEqual([]);
    });

    it('replaces invalid field values when changing the base plan', async () => {
        const user = userEvent.setup({ delay: null });
        const current = mount();
        await user.clear(screen.getByLabelText('Locations'));
        await user.clear(screen.getByLabelText(/lines.quota/));
        await user.clear(screen.getByLabelText(/lines.quantity/));
        expect(getProposalFormBlockers({ form: current() })).toHaveLength(3);
        await user.click(
            screen.getByRole('combobox', { name: 'admin-commercial-proposals.builder.lines.plan' })
        );
        await user.click(await screen.findByRole('option', { name: 'Silver' }));
        await user.click(screen.getByRole('button', { name: /lines.changePlanConfirm/ }));
        for (const body of bodies(current()))
            expect(body.lines[0]).toMatchObject({
                planVersionId: SILVER,
                limits: [{ key: 'locations', value: 1 }],
                entitlements: [{ key: 'leads', quota: 5 }],
                complements: []
            });
    });

    it('restores invalid limits and quotas to their base values', async () => {
        const user = userEvent.setup({ delay: null });
        const current = mount(
            setLimit({ form: ready(), index: 0, key: 'locations', value: 3, options })
        );
        await user.clear(screen.getByLabelText('Locations'));
        await user.clear(screen.getByLabelText(/lines.quota/));
        expect(getProposalFormBlockers({ form: current() })).toHaveLength(2);
        await user.click(screen.getByRole('button', { name: /lines.restore/ }));
        for (const body of bodies(current()))
            expect(body.lines[0]).toMatchObject({
                limits: [{ key: 'locations', value: 2 }],
                entitlements: [{ key: 'leads', quota: 10 }]
            });
        expect(screen.getByLabelText('Locations')).toHaveValue(2);
        expect(screen.getByLabelText(/lines.quota/)).toHaveValue(10);
    });
});
