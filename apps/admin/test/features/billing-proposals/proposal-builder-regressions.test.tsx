import {
    CommercialProposalCreateInputSchema,
    CommercialProposalDraftUpdateInputSchema,
    type CommercialProposalOptions,
    VerticalEnum
} from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ProposalItemsSection } from '@/features/billing-proposals/components/builder/ProposalItemsSection';
import { ProposalLinesSection } from '@/features/billing-proposals/components/builder/ProposalLinesSection';
import { ProposalPriceSection } from '@/features/billing-proposals/components/builder/ProposalPriceSection';
import { ProposalTermsSection } from '@/features/billing-proposals/components/builder/ProposalTermsSection';
import {
    addComplement,
    changeBasePlan,
    createEmptyProposalForm,
    getProposalFormBlockers,
    type ProposalForm
} from '@/features/billing-proposals/lib/proposal-form';
import {
    toDraftInput,
    toDraftUpdateInput
} from '@/features/billing-proposals/lib/proposal-form-mapping';
import es from '../../../../../packages/i18n/src/locales/es/admin-commercial-proposals.json';

const PLAN = '11111111-1111-4111-8111-111111111111';
const ADDON = '22222222-2222-4222-8222-222222222222';
const options: CommercialProposalOptions = {
    verticals: [
        {
            vertical: VerticalEnum.PARTNER,
            plans: [
                {
                    planId: PLAN,
                    planVersionId: PLAN,
                    name: 'Gold',
                    inheritsTouristVip: false,
                    entitlements: [{ key: 'leads', quota: 10 }],
                    limits: [{ key: 'locations', value: 2 }]
                }
            ],
            entitlements: [{ key: 'leads', label: 'Leads', metered: true }],
            limits: [{ key: 'locations', label: 'Locations' }],
            complements: [
                {
                    addonId: ADDON,
                    addonVersionId: ADDON,
                    slug: 'extra',
                    name: 'Extra',
                    scope: 'LISTING',
                    allowsQuantity: true
                }
            ]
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
            form: changeBasePlan({ form, index: 0, planVersionId: PLAN, options }),
            index: 0,
            addonVersionId: ADDON,
            options
        }),
        recipientName: 'Client',
        recipientEmail: 'client@example.com',
        amount: '100.00'
    };
}

describe('proposal numeric serialization', () => {
    it('omits a disabled invalid quota and requires a valid value when enabled again', async () => {
        const user = userEvent.setup({ delay: null });
        let current = ready();
        function Harness() {
            const [form, onChange] = useState(current);
            current = form;
            return (
                <ProposalLinesSection
                    form={form}
                    options={options}
                    onChange={onChange}
                    errorPath={getProposalFormBlockers({ form })[0]}
                />
            );
        }
        render(<Harness />);
        await user.clear(screen.getByLabelText(/lines.quota/));
        await user.click(screen.getByRole('switch', { name: 'Leads' }));
        expect(screen.queryByLabelText(/lines.quota/)).not.toBeInTheDocument();
        expect(getProposalFormBlockers({ form: current })).toEqual([]);
        const create = toDraftInput({ form: current });
        const update = toDraftUpdateInput({
            form: current,
            expectedUpdatedAt: '2026-12-01T00:00:00.000Z'
        });
        expect(create.lines[0]?.entitlements).toEqual([]);
        expect(update.lines[0]?.entitlements).toEqual([]);
        expect(CommercialProposalCreateInputSchema.safeParse(create).success).toBe(true);
        expect(CommercialProposalDraftUpdateInputSchema.safeParse(update).success).toBe(true);
        expect(screen.getByRole('switch', { name: 'Leads' })).not.toHaveAttribute(
            'aria-invalid',
            'true'
        );
        await user.click(screen.getByRole('switch', { name: 'Leads' }));
        const quota = screen.getByLabelText(/lines.quota/);
        expect(quota).toHaveValue(null);
        expect(getProposalFormBlockers({ form: current })).toContain(
            'lines.0.entitlements.0.quota'
        );
        expect(() => toDraftInput({ form: current })).toThrow('lines.0.entitlements.0.quota');
        await user.type(quota, '24');
        expect(toDraftInput({ form: current }).lines[0]?.entitlements[0]?.quota).toBe(24);
    });
    const cases = [
        { label: /terms.validityDays/, path: 'validityDays', invalid: '500', correction: '45' },
        { label: 'Locations', path: 'lines.0.limits.0.value', invalid: '-1', correction: '37' },
        {
            label: /lines.quota/,
            path: 'lines.0.entitlements.0.quota',
            invalid: '-1',
            correction: '25'
        },
        {
            label: /lines.quantity/,
            path: 'lines.0.complements.0.quantity',
            invalid: '0',
            correction: '3'
        },
        { label: /price.amount/, path: 'amount', invalid: '1.234,56', correction: '1234.56' }
    ];
    for (const entry of cases) {
        it.each([
            'invalid',
            'empty'
        ] as const)(`blocks ${entry.path} when %s, including after unmount`, async (mode) => {
            const user = userEvent.setup({ delay: null });
            let current = ready();
            function Harness({ show = true }: { readonly show?: boolean }) {
                const [form, setForm] = useState(current);
                current = form;
                return show ? (
                    <>
                        <ProposalLinesSection
                            form={form}
                            options={options}
                            onChange={setForm}
                        />
                        <ProposalTermsSection
                            form={form}
                            onChange={setForm}
                            currentConditionsText="Saved"
                        />
                        <ProposalPriceSection
                            form={form}
                            options={options}
                            onChange={setForm}
                        />
                    </>
                ) : null;
            }
            const view = render(<Harness />);
            const input = screen.getByLabelText(entry.label);
            await user.clear(input);
            if (mode === 'invalid') await user.type(input, entry.invalid);
            const assertBlocked = () => {
                expect(getProposalFormBlockers({ form: current })).toContain(entry.path);
                for (const serialize of [
                    () => toDraftInput({ form: current }),
                    () =>
                        toDraftUpdateInput({
                            form: current,
                            expectedUpdatedAt: '2026-12-01T00:00:00.000Z'
                        })
                ]) {
                    expect(serialize).toThrow();
                    try {
                        serialize();
                    } catch (error) {
                        expect(error).toMatchObject({
                            paths: expect.arrayContaining([entry.path])
                        });
                    }
                }
            };
            assertBlocked();
            view.rerender(<Harness show={false} />);
            assertBlocked();
            view.rerender(<Harness />);
            const reopened = screen.getByLabelText(entry.label);
            expect(reopened).toHaveAttribute('aria-invalid', 'true');
            await user.clear(reopened);
            await user.type(reopened, entry.correction);
            // Serialize before blur: pending valid text must replace the old numeric value too.
            expect(getProposalFormBlockers({ form: current })).not.toContain(entry.path);
            const create = toDraftInput({ form: current });
            const update = toDraftUpdateInput({
                form: current,
                expectedUpdatedAt: '2026-12-01T00:00:00.000Z'
            });
            expect(CommercialProposalCreateInputSchema.safeParse(create).success).toBe(true);
            expect(CommercialProposalDraftUpdateInputSchema.safeParse(update).success).toBe(true);
            const expected = entry.path === 'amount' ? 123456 : Number(entry.correction);
            const bodyPath = entry.path === 'amount' ? 'amountMinor' : entry.path;
            const atPath = (body: unknown) =>
                bodyPath
                    .split('.')
                    .reduce<unknown>((value, key) => (value as Record<string, unknown>)[key], body);
            expect(atPath(create)).toBe(expected);
            expect(atPath(update)).toBe(expected);
        });
    }
});

describe('proposal builder review polish', () => {
    it('uses voseo in Spanish numeric and amount validation', () => {
        expect(es.builder.validation.number).toMatch(/^Ingresá /);
        expect(es.builder.validation.amount).toMatch(/^Ingresá /);
    });

    it('describes a minimum-only number without a fictitious infinite upper bound', async () => {
        const user = userEvent.setup({ delay: null });
        function Harness() {
            const [form, onChange] = useState(ready());
            return (
                <ProposalLinesSection
                    form={form}
                    options={options}
                    onChange={onChange}
                />
            );
        }
        render(<Harness />);
        await user.clear(screen.getByLabelText('Locations'));
        expect(
            screen.getByText('admin-commercial-proposals.builder.validation.numberMinimum')
        ).toBeVisible();
    });

    it('keeps a pristine empty amount quiet but shows an error after editing it', async () => {
        const user = userEvent.setup({ delay: null });
        function Harness() {
            const [form, onChange] = useState({ ...ready(), amount: '' });
            return (
                <ProposalPriceSection
                    form={form}
                    options={options}
                    onChange={onChange}
                />
            );
        }
        render(<Harness />);
        const input = screen.getByLabelText(/price.amount/);
        expect(
            screen.queryByText('admin-commercial-proposals.builder.validation.amount')
        ).not.toBeInTheDocument();
        expect(input).not.toHaveAttribute('aria-invalid', 'true');
        await user.type(input, '1');
        await user.clear(input);
        expect(
            screen.getByText('admin-commercial-proposals.builder.validation.amount')
        ).toBeVisible();
    });

    it('visually disables item boundary controls while preserving their keyboard focus', () => {
        render(
            <ProposalItemsSection
                form={{ ...ready(), items: ['Only'] }}
                onChange={() => undefined}
            />
        );
        for (const name of [/items.moveUp/, /items.moveDown/]) {
            const button = screen.getByRole('button', { name });
            expect(button).toHaveAttribute('aria-disabled', 'true');
            expect(button).toHaveClass(
                'aria-disabled:opacity-50',
                'aria-disabled:cursor-not-allowed'
            );
        }
    });

    it('does not expand unrelated features when a switch receives focus', async () => {
        const user = userEvent.setup({ delay: null });
        const catalog = {
            ...options,
            verticals: options.verticals.map((entry) => ({
                ...entry,
                entitlements: [
                    ...entry.entitlements,
                    ...['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, label: key, metered: false }))
                ]
            }))
        };
        render(
            <ProposalLinesSection
                form={ready()}
                options={catalog}
                onChange={() => undefined}
            />
        );
        await user.click(screen.getByRole('switch', { name: 'Leads' }));
        expect(screen.queryByRole('switch', { name: 'e' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /lines.moreFeatures/ })).toHaveAttribute(
            'aria-expanded',
            'false'
        );
    });

    it('identifies an unavailable saved plan instead of asking to choose one', () => {
        const initial = ready();
        render(
            <ProposalLinesSection
                form={{
                    ...initial,
                    lines: initial.lines.map((line) => ({
                        ...line,
                        planVersionId: ADDON,
                        baseUnavailable: true
                    }))
                }}
                options={options}
                onChange={() => undefined}
            />
        );
        const select = screen.getByRole('combobox', { name: /lines.plan/ });
        expect(select).toHaveTextContent(
            'admin-commercial-proposals.builder.lines.unavailablePlan'
        );
        expect(select).not.toHaveTextContent('admin-commercial-proposals.builder.lines.choosePlan');
    });
});
