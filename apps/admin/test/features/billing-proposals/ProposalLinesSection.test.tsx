import { type CommercialProposalOptions, UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ProposalLinesSection } from '@/features/billing-proposals/components/builder/ProposalLinesSection';
import {
    addComplement,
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

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string, values?: Record<string, string>) =>
            key.endsWith('.allListings') ? `${key}: ${values?.vertical}` : key
    })
}));

async function choosePlan(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(
        screen.getByRole('combobox', { name: 'admin-commercial-proposals.builder.lines.plan' })
    );
    await user.click(await screen.findByRole('option', { name }));
}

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
            entitlements: [
                { key: 'leads', label: 'Leads', metered: true },
                { key: 'alpha', label: 'Alpha', metered: false },
                { key: 'beta', label: 'Beta', metered: false }
            ],
            limits: [
                { key: 'locations', label: 'Locations' },
                { key: 'photos', label: 'Photos' },
                { key: 'videos', label: 'Videos' }
            ],
            complements: [
                {
                    addonId: ADDON,
                    addonVersionId: ADDON_VERSION,
                    slug: 'extra',
                    name: 'Extra',
                    scope: 'LISTING',
                    allowsQuantity: true
                },
                {
                    addonId: ADDON,
                    addonVersionId: PLAN,
                    slug: 'fixed',
                    name: 'Fixed',
                    scope: 'VERTICAL_SUBSCRIPTION',
                    allowsQuantity: false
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
    errorPath,
    catalog = options
}: {
    readonly initial?: ProposalForm;
    readonly errorPath?: string;
    readonly catalog?: CommercialProposalOptions;
}) {
    const [form, setForm] = useState(initial);
    return (
        <>
            <ProposalLinesSection
                form={form}
                options={catalog}
                errorPath={errorPath}
                onChange={setForm}
            />
            <div data-testid="state">{JSON.stringify(form)}</div>
        </>
    );
}

describe('ProposalLinesSection (HOS-3302)', () => {
    it('keeps a formerly adjusted collapsed row visible while it has keyboard focus', async () => {
        const user = userEvent.setup({ delay: null });
        const catalog = {
            ...options,
            verticals: options.verticals.map((entry) => ({
                ...entry,
                entitlements: [
                    ...entry.entitlements,
                    ...['gamma', 'delta'].map((key) => ({ key, label: key, metered: false }))
                ]
            }))
        };
        const initial = {
            ...withPlan(),
            lines: withPlan().lines.map((line) => ({
                ...line,
                entitlements: [...line.entitlements, { key: 'delta', quota: null }]
            }))
        };
        render(
            <Harness
                initial={initial}
                catalog={catalog}
            />
        );
        const toggle = screen.getByRole('switch', { name: 'delta' });
        await user.click(toggle);
        expect(toggle).toBeVisible();
        expect(toggle).toHaveFocus();
    });
    it('opens collapsed feature errors and focuses an unmetered switch', () => {
        const catalog = {
            ...options,
            verticals: options.verticals.map((entry) => ({
                ...entry,
                entitlements: [
                    ...entry.entitlements,
                    ...['gamma', 'delta', 'epsilon'].map((key) => ({
                        key,
                        label: key,
                        metered: false
                    }))
                ]
            }))
        };
        const initial = {
            ...withPlan(),
            lines: withPlan().lines.map((line) => ({
                ...line,
                entitlements: [...line.entitlements, { key: 'epsilon', quota: null }],
                baseEntitlements: [...line.baseEntitlements, { key: 'epsilon', quota: null }]
            }))
        };
        const view = render(
            <Harness
                initial={initial}
                catalog={catalog}
            />
        );
        expect(screen.queryByRole('switch', { name: 'epsilon' })).not.toBeInTheDocument();
        view.rerender(
            <Harness
                initial={initial}
                catalog={catalog}
                errorPath="lines.0.entitlements.1"
            />
        );
        expect(screen.getByRole('switch', { name: 'epsilon' })).toHaveFocus();
    });

    it('asks before discarding complements even without plan adjustments', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <Harness
                initial={addComplement({
                    form: withPlan(),
                    index: 0,
                    addonVersionId: ADDON_VERSION,
                    options
                })}
            />
        );
        await choosePlan(user, 'Silver');
        expect(screen.getByRole('alertdialog')).toBeVisible();
        await user.click(
            screen.getByRole('button', { name: 'admin-commercial-proposals.common.cancel' })
        );
        expect(screen.getByTestId('state')).toHaveTextContent(ADDON_VERSION);
    });

    it('keeps the same quota node and focus while typing characters and committing on blur', async () => {
        const user = userEvent.setup({ delay: null });
        render(<Harness initial={withPlan()} />);
        const quota = screen.getByRole('spinbutton', { name: /lines.quota/ });
        await user.click(quota);
        await user.keyboard('{End}55');
        expect(quota).toHaveValue(1055);
        expect(quota).toHaveFocus();
        expect(screen.getByRole('spinbutton', { name: /lines.quota/ })).toBe(quota);
        await user.tab();
        expect(screen.getByTestId('state')).toHaveTextContent('"quota":1055');
        const header =
            screen
                .getByText('admin-commercial-proposals.builder.verticals.partner')
                .closest('[data-slot="card-header"]') ??
            screen.getByText('admin-commercial-proposals.builder.verticals.partner').parentElement;
        expect(header).toHaveTextContent('admin-commercial-proposals.builder.lines.changed');
    });

    it('gives absent catalog rows unique stable ids, labels and keyboard focus', async () => {
        const user = userEvent.setup({ delay: null });
        const { container } = render(<Harness initial={withPlan()} />);
        expect(
            screen.queryAllByText('admin-commercial-proposals.builder.lines.changed')
        ).toHaveLength(0);
        const beta = screen.getByRole('switch', { name: 'Beta' });
        const id = beta.id;
        beta.focus();
        await user.keyboard(' ');
        expect(beta).toHaveFocus();
        expect(beta).toHaveAttribute('aria-checked', 'true');
        expect(beta.id).toBe(id);
        const ids = [...container.querySelectorAll('[id]')].map((node) => node.id);
        expect(new Set(ids).size).toBe(ids.length);
        await user.click(screen.getByText('Alpha'));
        expect(screen.getByRole('switch', { name: 'Alpha' })).toHaveAttribute(
            'aria-checked',
            'true'
        );
    });

    it('focuses errors only on path changes, without stealing numeric edits', async () => {
        const user = userEvent.setup({ delay: null });
        const initial = addComplement({
            form: withPlan(),
            index: 0,
            addonVersionId: ADDON_VERSION,
            options
        });
        const view = render(
            <Harness
                initial={initial}
                errorPath="lines.0.complements.0"
            />
        );
        expect(screen.getByRole('spinbutton', { name: /lines.quantity/ })).toHaveFocus();
        const limit = screen.getByRole('spinbutton', { name: 'Locations' });
        await user.click(limit);
        await user.keyboard('{End}77');
        expect(limit).toHaveValue(277);
        await user.tab();
        expect(screen.getByTestId('state')).toHaveTextContent('"value":277');
        view.rerender(
            <Harness
                initial={initial}
                errorPath="lines.0.entitlements.0.quota"
            />
        );
        expect(screen.getByRole('spinbutton', { name: /lines.quota/ })).toHaveFocus();
    });

    it('retains blank limits without silently saving zero and supports retyping', async () => {
        const user = userEvent.setup({ delay: null });
        render(<Harness initial={withPlan()} />);
        const limit = screen.getByRole('spinbutton', { name: 'Locations' });
        await user.clear(limit);
        await user.tab();
        expect(limit).toHaveValue(null);
        expect(limit).toHaveAttribute('aria-invalid', 'true');
        expect(screen.getByTestId('state')).toHaveTextContent('"value":2');
        await user.type(limit, '37');
        await user.tab();
        expect(screen.getByTestId('state')).toHaveTextContent('"value":37');
    });

    it('retypes, removes complements and explains listing scope and hidden plans', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <Harness
                initial={addComplement({
                    form: withPlan(),
                    index: 0,
                    addonVersionId: ADDON_VERSION,
                    options
                })}
            />
        );
        expect(
            screen.getByText('admin-commercial-proposals.builder.lines.planHiddenHelp')
        ).toBeVisible();
        expect(
            screen.getByText(/admin-commercial-proposals.builder.lines.allListings/)
        ).toBeVisible();
        expect(
            screen.getByText(/admin-commercial-proposals.builder.lines.allListings/)
        ).toHaveTextContent('admin-commercial-proposals.builder.verticals.partner');
        const quantity = screen.getByRole('spinbutton', { name: /lines.quantity/ });
        await user.clear(quantity);
        await user.type(quantity, '3');
        await user.tab();
        expect(screen.getByTestId('state')).toHaveTextContent('"quantity":3');
        await user.click(screen.getByRole('button', { name: /lines.removeComplement/ }));
        expect(screen.getByTestId('state')).toHaveTextContent('"complements":[]');
    });

    it('keeps fixed quantities disabled and focuses their error container', () => {
        render(
            <Harness
                initial={addComplement({
                    form: withPlan(),
                    index: 0,
                    addonVersionId: PLAN,
                    options
                })}
                errorPath="lines.0.complements.0"
            />
        );
        const quantity = screen.getByRole('spinbutton', { name: /lines.quantity/ });
        expect(quantity).toBeDisabled();
        expect(quantity.closest('[data-focus-container]')).toHaveFocus();
    });

    it('focuses an unlimited limit via its finite toggle', () => {
        render(
            <Harness
                initial={setLimit({
                    form: withPlan(),
                    index: 0,
                    key: 'locations',
                    value: UNLIMITED_LIMIT_VALUE,
                    options
                })}
                errorPath="lines.0.limits.0"
            />
        );
        expect(screen.getByRole('button', { name: /lines.setFinite/ })).toHaveFocus();
    });

    it('completes or removes the suggested Partner line', async () => {
        const user = userEvent.setup({ delay: null });
        const first = render(<Harness />);
        expect(
            screen.getByText('admin-commercial-proposals.builder.lines.suggested')
        ).toBeInTheDocument();
        await choosePlan(user, 'Gold');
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
        await choosePlan(user, 'Silver');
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
