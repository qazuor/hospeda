import { render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TouristPlanAction } from '@/components/billing/TouristPlanAction.client';

const load = vi.hoisted(() => vi.fn());
vi.mock('@/lib/billing/pricing-situation', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/billing/pricing-situation')>()),
    loadPricingSituation: load
}));

const plans = [
    { id: 'plan-base', name: 'Base', monthlyPriceArs: 0, sortOrder: 0, isActive: true },
    {
        id: 'plan-plus',
        name: 'Travel Plus',
        monthlyPriceArs: 1_500_000,
        planVersionId: 'plus',
        sortOrder: 1,
        isActive: true,
        billingOptions: { monthly: 'monthly-plus', annual: null }
    }
];
const props = { locale: 'es', plans, href: '/es/planes/turistas/', label: 'Ver planes' } as const;
const inherited = { ok: true, data: { situation: 'TOURIST_VIP_INHERITED' } } as const;
const granted = {
    ok: true,
    data: {
        situation: 'GRANTED',
        planId: 'plan-plus',
        planVersionId: 'older-floor-version',
        planName: 'Travel Plus',
        since: '2026-11-01T10:00:00.000Z'
    }
} as const;

describe('tourist commercial action', () => {
    it('renders the catalog offer without a session in public HTML', () => {
        const html = renderToString(<TouristPlanAction {...props} />);

        expect(html).toContain('Base o Travel Plus desde');
        expect(html).toContain('15.000');
        expect(html).not.toContain('Tu plan actual');
        expect(load).not.toHaveBeenCalled();
    });

    it('leaves the price sentence out when the card prints its own price line', () => {
        const html = renderToString(
            <TouristPlanAction
                {...props}
                showOfferCopy={false}
            />
        );

        expect(html).not.toContain('Base o Travel Plus desde');
        expect(html).not.toContain('<a');
    });

    it.each([
        false,
        true
    ])('uses the theme-aware flat accent CTA after resolving a guest (full width: %s)', async (fullWidth) => {
        load.mockResolvedValueOnce({ ok: false, error: { status: 401, message: 'guest' } });
        render(
            <TouristPlanAction
                {...props}
                fullWidth={fullWidth}
            />
        );
        const link = await screen.findByRole('link', { name: props.label });

        expect(link?.textContent).toBe(props.label);
        expect([...(link?.classList ?? [])]).toEqual(
            expect.arrayContaining(['btn-gradient--accent', 'btn-gradient--flat'])
        );
        expect(link?.classList.contains('fullWidth')).toBe(fullWidth);
    });

    it('names the catalog floor and upgrades a signed-in free traveler', async () => {
        load.mockResolvedValueOnce({ ok: true, data: { situation: 'CHECKOUT' } });

        render(<TouristPlanAction {...props} />);

        expect(await screen.findByText('Tu plan actual: Base')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Pasate a Travel Plus' })).toHaveAttribute(
            'href',
            props.href
        );
    });

    it('lets the paid subscriber manage instead of buying again', async () => {
        load.mockResolvedValueOnce({
            ok: true,
            data: { situation: 'SUBSCRIBED', status: 'ACTIVE', planVersionId: 'plus' }
        });

        render(<TouristPlanAction {...props} />);

        expect(await screen.findByText('Tu plan actual: Travel Plus')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Gestionar mi plan' })).toHaveAttribute(
            'href',
            '/es/mi-cuenta/suscripcion/?domain=tourist'
        );
        expect(screen.queryByText(/desde/)).not.toBeInTheDocument();
    });

    it('explains inherited VIP and links to usable benefits without offering management', async () => {
        load.mockResolvedValueOnce(inherited);
        const catalog = [
            ...plans,
            {
                name: 'Travel Premium',
                monthlyPriceArs: 2_000_000,
                planVersionId: 'premium',
                sortOrder: 2,
                entitlements: ['vip_promotions_access'],
                isActive: true,
                billingOptions: { monthly: 'monthly-premium', annual: null }
            }
        ];

        render(
            <TouristPlanAction
                {...props}
                plans={catalog}
                mode="compare"
            />
        );

        expect(
            await screen.findByText('Tu plan ya incluye Turista VIP: no hace falta comprarlo.')
        ).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Gestionar mi plan' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: props.label })).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: /promociones/i })).toHaveAttribute(
            'href',
            '/es/promociones/'
        );
        expect(screen.queryByText(/Pasate a|desde|Tu plan actual: Base/)).not.toBeInTheDocument();
    });

    it('marks only the inherited comparison column and never the free card', async () => {
        load.mockResolvedValue(inherited);

        render(
            <>
                <div data-testid="free-card">
                    <TouristPlanAction
                        {...props}
                        plans={plans.slice(0, 1)}
                        mode="freeCard"
                    />
                </div>
                <div data-testid="free-column">
                    <TouristPlanAction
                        {...props}
                        mode="column"
                        planVersionId="floor"
                    />
                </div>
                <div data-testid="paid-column">
                    <TouristPlanAction
                        {...props}
                        mode="column"
                        planVersionId="plus"
                    />
                </div>
            </>
        );

        const marker = await within(screen.getByTestId('paid-column')).findByText('Tu plan actual');
        expect(marker).toHaveAttribute('data-current-tourist-plan');
        expect(within(screen.getByTestId('free-card')).queryByText('Tu plan actual')).toBeNull();
        expect(within(screen.getByTestId('free-column')).queryByText('Tu plan actual')).toBeNull();
    });

    it('HOS-2665 shows the granted plan as current with no purchase, management or renewal', async () => {
        for (const mode of ['offer', 'compare', 'closing'] as const) {
            load.mockResolvedValueOnce(granted);
            const { unmount } = render(
                <TouristPlanAction
                    {...props}
                    mode={mode}
                />
            );

            expect(await screen.findByText('Tu plan actual: Travel Plus')).toBeInTheDocument();
            expect(screen.getByText('Plan cedido, sin vencimiento')).toBeInTheDocument();
            expect(screen.queryByRole('link')).not.toBeInTheDocument();
            expect(screen.queryByText(/Pasate a|desde|Tu plan actual: Base|hasta/)).toBeNull();
            unmount();
        }
    });

    it('HOS-2665 marks the granted comparison column and leaves the free card unmarked', async () => {
        load.mockResolvedValue(granted);

        render(
            <>
                <div data-testid="free-card">
                    <TouristPlanAction
                        {...props}
                        plans={plans.slice(0, 1)}
                        mode="freeCard"
                    />
                </div>
                <div data-testid="paid-column">
                    <TouristPlanAction
                        {...props}
                        mode="column"
                        planVersionId="plus"
                    />
                </div>
            </>
        );

        const marker = await within(screen.getByTestId('paid-column')).findByText('Tu plan actual');
        expect(marker).toHaveAttribute('data-current-tourist-plan');
        const freeCard = screen.getByTestId('free-card');
        expect(within(freeCard).queryByText('Tu plan actual')).toBeNull();
        expect(within(freeCard).queryByRole('link')).toBeNull();
    });

    describe('compare mode without the comparison copy (HOS-2647)', () => {
        const catalog = [
            ...plans.slice(0, 1),
            {
                ...plans[1],
                entitlements: ['vip_promotions_access']
            }
        ];
        const lean = {
            ...props,
            plans: catalog,
            mode: 'compare',
            showComparisonCopy: false
        } as const;
        const copyLine = /Base o Travel Plus desde|Base vs\. Travel Plus|vs\./;

        it('shows only the button for an anonymous viewer, with no offer line or plain benefits', () => {
            const html = renderToString(<TouristPlanAction {...lean} />);

            expect(html).not.toMatch(copyLine);
            expect(html).not.toContain('<ul');
            expect(html).not.toContain('<a');
        });

        it('keeps the upgrade label and plan line for a free viewer, with no plain benefits', async () => {
            load.mockResolvedValueOnce({ ok: true, data: { situation: 'CHECKOUT' } });

            const { container } = render(<TouristPlanAction {...lean} />);

            expect(await screen.findByText('Tu plan actual: Base')).toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'Pasate a Travel Plus' })).toBeInTheDocument();
            expect(container.querySelector('ul')).toBeNull();
            expect(container.textContent).not.toMatch(copyLine);
        });

        it('keeps the plan line and the benefit links for a paid viewer', async () => {
            load.mockResolvedValueOnce({
                ok: true,
                data: { situation: 'SUBSCRIBED', status: 'ACTIVE', planVersionId: 'plus' }
            });

            const { container } = render(<TouristPlanAction {...lean} />);

            expect(await screen.findByText('Tu plan actual: Travel Plus')).toBeInTheDocument();
            expect(screen.getByRole('link', { name: /promociones/i })).toHaveAttribute(
                'href',
                '/es/promociones/'
            );
            expect(screen.getByRole('link', { name: 'Gestionar mi plan' })).toBeInTheDocument();
            expect(container.textContent).not.toMatch(copyLine);
        });

        it('keeps the granted state and the benefit links for a granted viewer', async () => {
            load.mockResolvedValueOnce(granted);

            const { container } = render(<TouristPlanAction {...lean} />);

            expect(await screen.findByText('Tu plan actual: Travel Plus')).toBeInTheDocument();
            expect(container.querySelector('[data-tourist-plan-granted]')).not.toBeNull();
            expect(container.querySelector('ul')).not.toBeNull();
            expect(container.textContent).not.toMatch(copyLine);
        });

        it('keeps the inherited-VIP explanation and the benefit links', async () => {
            load.mockResolvedValueOnce(inherited);

            const { container } = render(<TouristPlanAction {...lean} />);

            expect(
                await screen.findByText('Tu plan ya incluye Turista VIP: no hace falta comprarlo.')
            ).toBeInTheDocument();
            expect(screen.getByRole('link', { name: /promociones/i })).toBeInTheDocument();
            expect(container.textContent).not.toMatch(copyLine);
        });

        it('leaves compare mode untouched by default', () => {
            const html = renderToString(
                <TouristPlanAction
                    {...props}
                    plans={catalog}
                    mode="compare"
                />
            );

            expect(html).toMatch(copyLine);
        });
    });
});
