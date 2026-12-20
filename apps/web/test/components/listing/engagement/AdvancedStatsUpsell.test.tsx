/**
 * @file AdvancedStatsUpsell.test.tsx
 * @description HOS-2938: the locked advanced-statistics notice offers both ways out, the
 * catalog add-on of the vertical and the plan that includes the key.
 */

import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdvancedStatsUpsell } from '../../../../src/components/listing/engagement/AdvancedStatsUpsell.client';

vi.mock('../../../../src/lib/i18n', () => ({
    createT: () => (key: string) => key,
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) =>
            Object.entries(params ?? {}).reduce(
                (value, [name, item]) => value.replace(`{{${name}}}`, String(item)),
                fallback ?? key
            ),
        tPlural: (_key: string, count: number) => `${count}`
    })
}));
vi.mock('../../../../src/components/listing/engagement/AdvancedStatsUpsell.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_target, key) => String(key) })
}));

const statsOffer = (over: Record<string, unknown> = {}) => ({
    productId: '11111111-1111-4111-8111-111111111111',
    addonVersionId: '22222222-2222-4222-8222-222222222222',
    slug: 'advanced-stats-venue',
    name: 'Estadísticas avanzadas',
    description: null,
    chargeKind: 'PERIODICO' as const,
    cycle: 'monthly' as const,
    price: 800_000,
    currency: 'ARS' as const,
    compatibleVerticals: ['venue'],
    grantedKeys: ['view_advanced_stats'],
    scopeType: 'VERTICAL_SUBSCRIPTION' as const,
    validity: 'WHILE_SUBSCRIPTION_ALIVE' as const,
    validityDays: null,
    freeUnderGrantVerticals: [],
    ...over
});

function offersReturning(items: readonly ReturnType<typeof statsOffer>[]) {
    return vi.fn(async () => ({ ok: true as const, data: { items, grantOptions: [] } }));
}

describe('AdvancedStatsUpsell (HOS-2938)', () => {
    it('offers the catalog add-on with its price and the unlocking plan', async () => {
        // Arrange
        const fetchOffers = offersReturning([statsOffer()]);

        // Act
        render(
            <AdvancedStatsUpsell
                locale="es"
                vertical="venue"
                pricingPath="planes/comer-y-salir/precios"
                unlockingPlanName="Premium"
                fetchOffers={fetchOffers as never}
            />
        );

        // Assert
        const addon = await screen.findByTestId('advanced-stats-upsell-addon');
        expect(addon).toHaveTextContent('Estadísticas avanzadas');
        expect(addon.textContent).toMatch(/8\.000/);
        expect(addon).toHaveAttribute(
            'href',
            '/es/mi-cuenta/complementos/?product=advanced-stats-venue#addons-venue'
        );
        expect(screen.getByTestId('advanced-stats-upsell-plan')).toHaveTextContent(
            'Pasarte a Premium'
        );
        expect(screen.getByTestId('advanced-stats-upsell-plan')).toHaveAttribute(
            'href',
            expect.stringContaining('planes/comer-y-salir/precios')
        );
    });

    it('shows only the plan link when the catalog sells no add-on for the vertical', async () => {
        // Arrange: the only stats add-on belongs to another vertical.
        const fetchOffers = offersReturning([
            statsOffer({ compatibleVerticals: ['accommodation'] })
        ]);

        // Act
        render(
            <AdvancedStatsUpsell
                locale="es"
                vertical="experience"
                pricingPath="planes/experiencias/precios"
                unlockingPlanName="Premium"
                fetchOffers={fetchOffers as never}
            />
        );

        // Assert
        await waitFor(() => expect(fetchOffers).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('advanced-stats-upsell-addon')).toBeNull();
        expect(screen.getByTestId('advanced-stats-upsell-plan')).toBeInTheDocument();
    });

    it('keeps the plan link and names no plan when the catalog read fails', async () => {
        // Arrange
        const fetchOffers = vi.fn(async () => {
            throw new Error('network');
        });

        // Act
        render(
            <AdvancedStatsUpsell
                locale="es"
                vertical="accommodation"
                pricingPath="planes/anfitriones/precios"
                unlockingPlanName={null}
                fetchOffers={fetchOffers as never}
            />
        );

        // Assert
        await waitFor(() => expect(fetchOffers).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('advanced-stats-upsell-addon')).toBeNull();
        expect(screen.getByTestId('advanced-stats-upsell-plan')).toHaveTextContent('Ver planes');
    });
});
