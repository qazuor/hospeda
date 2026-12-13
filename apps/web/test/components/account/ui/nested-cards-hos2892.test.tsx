/**
 * @file nested-cards-hos2892.test.tsx
 * @description HOS-2892: secondary cards nested in a kit Section, rendered: the `feature`
 * PlanSummary, the OptionCard with icon tile and price footer, and the receipt row with its
 * icon tile. The shared tint recipe and the call-site source contracts live in
 * `nested-cards-hos2892.guard.test.ts` (HOS-2799 T-7.6 split them out).
 */

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SubscriptionNextCharge } from '@/components/account/SubscriptionNextCharge.client';
import {
    IconTile,
    OptionCard,
    PlanSummary,
    PlanSummaryFact,
    StatusPill
} from '@/components/account/ui';
import { resolveMySubscriptionSummary } from '@/lib/billing/my-subscription-summary';
import { resolveSubscriptionVerticalIcon } from '@/lib/billing/subscription-vertical-icon';
import { createTranslations } from '@/lib/i18n';

vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { listMine: vi.fn() }
}));

describe('IconTile', () => {
    it('is decorative and carries its icon', () => {
        const { container } = render(
            <IconTile size="md">
                <span data-testid="icon" />
            </IconTile>
        );
        const tile = container.querySelector('[data-kit-icon-tile]');
        expect(tile).toHaveAttribute('aria-hidden', 'true');
        expect(within(tile as HTMLElement).getByTestId('icon')).toBeInTheDocument();
    });
});

describe('PlanSummary variant="feature"', () => {
    it('draws the icon tile, name, scope and status, money tiles, extra facts and the body', () => {
        render(
            <PlanSummary
                variant="feature"
                name="Básico"
                icon={<span data-testid="icon" />}
                scope="Alojamiento"
                status={<StatusPill tone="success">Activa</StatusPill>}
                price="$ 18.000 por mes"
                priceLabel="Precio"
                renewal="6 de enero de 2027, por $ 18.000"
                renewalLabel="Próximo cobro"
                facts={<PlanSummaryFact label="Servicio hasta">1 de febrero</PlanSummaryFact>}
            >
                <p>Aviso</p>
            </PlanSummary>
        );
        const article = screen.getByRole('article');
        expect(article).toHaveAttribute('data-variant', 'feature');
        expect(within(article).getByRole('heading', { level: 3, name: 'Básico' })).toBeVisible();
        expect(article.querySelector('[data-kit-icon-tile] [data-testid="icon"]')).not.toBeNull();
        expect([...article.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
            'Alojamiento',
            '$ 18.000 por mes',
            '6 de enero de 2027, por $ 18.000',
            '1 de febrero',
            'Aviso'
        ]);
        for (const label of ['Precio', 'Próximo cobro', 'Servicio hasta', 'Activa']) {
            expect(within(article).getByText(label)).toBeInTheDocument();
        }
    });

    it('leads with the renewal tile when the next charge is discounted', () => {
        render(
            <PlanSummary
                variant="feature"
                name="Plan"
                emphasis="renewal"
                price="$ 18.000 por mes"
                priceLabel="Precio normal"
                renewal="29 de diciembre, por $ 14.300,00"
                renewalLabel="Próximo pago, con tu descuento"
            />
        );
        const values = [...screen.getByRole('article').querySelectorAll('p')];
        expect(values.map((p) => p.textContent)).toEqual([
            '29 de diciembre, por $ 14.300,00',
            '$ 18.000 por mes'
        ]);
        expect(values[0]?.parentElement).toHaveAttribute('data-lead');
        expect(values[1]?.parentElement).not.toHaveAttribute('data-lead');
    });

    it('draws no facts block without money or facts, and the default variant stays as it was', () => {
        const { rerender } = render(
            <PlanSummary
                variant="feature"
                name="Plan"
            />
        );
        expect(screen.getByRole('article').querySelectorAll('p')).toHaveLength(0);
        rerender(
            <PlanSummary
                name="Plan"
                icon={<span data-testid="icon" />}
                price="$ 1"
            />
        );
        expect(screen.getByRole('article')).not.toHaveAttribute('data-variant');
        // `icon` is a feature-only slot.
        expect(screen.queryByTestId('icon')).toBeNull();
    });
});

describe('SubscriptionNextCharge layout="tiles"', () => {
    const row = {
        id: '123e4567-e89b-42d3-a456-426614174000',
        vertical: 'accommodation',
        status: 'ACTIVE',
        paymentMethod: 'CARD',
        serviceEndsAt: null,
        graceEndsAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        paidAfterCancellation: null,
        pause: null,
        succession: null,
        promo: null,
        plan: { slug: 'test', name: 'Test', amount: 1800000, currency: 'ARS', cycle: 'monthly' },
        nextCharge: { at: '2027-01-06T03:00:00.000Z', amount: 1800000, currency: 'ARS' }
    } as const;

    it('renders price and next charge as labelled tiles, keeping both testids', () => {
        render(
            <PlanSummary
                variant="feature"
                name="Básico"
                money={
                    <SubscriptionNextCharge
                        initialRow={row}
                        locale="es"
                        layout="tiles"
                    />
                }
            />
        );
        expect(screen.getByText('Precio')).toBeInTheDocument();
        expect(screen.getByText('Próximo cobro')).toBeInTheDocument();
        expect(screen.getByTestId('my-subscription-price')).toHaveTextContent('por mes');
        const next = screen.getByTestId('my-subscription-next-charge');
        expect(next).toHaveTextContent(/, por \$/u);
        expect(next).toHaveAttribute('aria-live', 'polite');
    });

    it('the resolver labels a discounted next charge and keeps the list price apart', () => {
        const { t } = createTranslations('es');
        const discounted = {
            ...row,
            promo: { endsAt: null },
            nextCharge: { ...row.nextCharge, amount: 1430000 }
        };
        const { facts } = resolveMySubscriptionSummary({ row: discounted, locale: 'es', t });
        expect(facts.priceLabel).toBe('Precio normal');
        expect(facts.priceValue).toMatch(/por mes$/u);
        expect(facts.nextChargeLabel).toBe('Próximo pago, con tu descuento');
        expect(facts.nextChargeValue).toMatch(/, por \$\s14\.300,00$/u);
    });
});

describe('OptionCard icon and footer', () => {
    it('draws the icon tile and the footer inside the one native button', async () => {
        const user = userEvent.setup({ delay: null });
        const onClick = vi.fn();
        render(
            <OptionCard
                title="Pack de fotos"
                description="Suma 20 fotos"
                icon={<span data-testid="icon" />}
                footer="$ 5.000 · Cada mes"
                badge={<StatusPill tone="success">Activo</StatusPill>}
                data-testid="addon-offer-1"
                onClick={onClick}
            />
        );
        const card = screen.getByTestId('addon-offer-1');
        expect(card.tagName).toBe('BUTTON');
        expect(card.querySelector('[data-kit-icon-tile]')).toHaveAttribute('aria-hidden', 'true');
        expect(card).toHaveTextContent('$ 5.000 · Cada mes');
        expect(card).toHaveTextContent('Activo');
        expect(screen.getByRole('button', { name: /Pack de fotos/u })).toBe(card);
        await user.click(card);
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('a disabled card with icon and footer still cannot be activated', async () => {
        const user = userEvent.setup({ delay: null });
        const onClick = vi.fn();
        render(
            <OptionCard
                title="Destacado"
                icon={<span />}
                footer="$ 1"
                disabled
                onClick={onClick}
            />
        );
        const card = screen.getByRole('button', { name: /Destacado/u });
        expect(card).toBeDisabled();
        await user.click(card);
        expect(onClick).not.toHaveBeenCalled();
    });
});

describe('vertical icons', () => {
    it('resolves every business vertical and falls back for an unknown one', () => {
        const known = ['accommodation', 'venue', 'experience', 'tourist', 'partner'].map(
            (vertical) => resolveSubscriptionVerticalIcon({ vertical })
        );
        expect(new Set(known).size).toBe(5);
        const unknown = resolveSubscriptionVerticalIcon({ vertical: 'nope' });
        expect(known).not.toContain(unknown);
    });
});
