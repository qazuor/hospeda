/**
 * HOS-3957 / AC-F1-9.6 — sponsorship prices read as pesos, not centavos.
 *
 * The stored value is integer centavos; the tabs used to print it as if it
 * were pesos, so every price looked a hundred times more expensive. The cell
 * must divide by 100 and format with the row's own currency — the schema
 * stores `priceCurrency` per row, so a hardcoded ARS would mislabel USD rows.
 * A USD row asserts the `US$` prefix explicitly: `not.toMatch(/ARS/)` alone
 * could never fail, because a fixed ARS formats as `$ 15.000,00` anyway.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SponsorshipLevelsTab } from '@/features/sponsorships/components/SponsorshipLevelsTab';
import { SponsorshipPackagesTab } from '@/features/sponsorships/components/SponsorshipPackagesTab';

const queries = vi.hoisted(() => ({
    levels: vi.fn(),
    packages: vi.fn(),
    toggleLevel: vi.fn(),
    togglePackage: vi.fn()
}));

vi.mock('@/features/sponsorships/hooks/useSponsorshipQueries', async (importOriginal) => {
    const original =
        await importOriginal<
            typeof import('@/features/sponsorships/hooks/useSponsorshipQueries')
        >();
    return {
        ...original,
        useSponsorshipLevelsQuery: queries.levels,
        useSponsorshipPackagesQuery: queries.packages,
        useToggleLevelActiveMutation: queries.toggleLevel,
        useTogglePackageActiveMutation: queries.togglePackage
    };
});

vi.mock('@/features/sponsorships/components/CreateSponsorshipPackageDialog', () => ({
    CreateSponsorshipPackageDialog: () => null
}));

const hooksEmpty = () => ({
    mutate: () => {},
    isPending: false,
    variables: undefined
});

function page({ items, total }: { items: unknown[]; total: number }) {
    return {
        data: {
            items,
            pagination: { page: 1, pageSize: 20, total, totalPages: 1 }
        },
        isLoading: false,
        error: undefined,
        refetch: () => {}
    };
}

function Wrapper({ children }: { readonly children: ReactNode }) {
    return createElement(QueryClientProvider, { client: new QueryClient() }, children);
}

const levelRow = (overrides: Record<string, unknown>) => ({
    id: 'lvl-1',
    name: 'Nivel Oro',
    targetType: 'EVENT',
    priceAmount: 1500000,
    priceCurrency: 'ARS',
    isActive: true,
    ...overrides
});

const packageRow = (overrides: Record<string, unknown>) => ({
    id: 'pkg-1',
    name: 'Paquete Oro',
    priceAmount: 1500000,
    priceCurrency: 'ARS',
    isActive: true,
    ...overrides
});

describe('sponsorship price formatting (HOS-3957)', () => {
    it('a 1500000-centavos ARS level reads as 15.000, not 1.500.000', async () => {
        queries.levels.mockReturnValue(page({ items: [levelRow({})], total: 1 }));
        queries.toggleLevel.mockImplementation(hooksEmpty);

        render(
            <Wrapper>
                <SponsorshipLevelsTab />
            </Wrapper>
        );

        await waitFor(() => expect(screen.getByText('Nivel Oro')).toBeInTheDocument());

        const priceCell = screen.getByText(/15\.000/);
        expect(priceCell.textContent).not.toMatch(/1\.500\.000/);
    });

    it('a USD level keeps its own currency and prints the dollar sign', async () => {
        queries.levels.mockReturnValue(
            page({ items: [levelRow({ id: 'lvl-2', priceCurrency: 'USD' })], total: 1 })
        );
        queries.toggleLevel.mockImplementation(hooksEmpty);

        render(
            <Wrapper>
                <SponsorshipLevelsTab />
            </Wrapper>
        );

        await waitFor(() => expect(screen.getByText(/15\.000/)).toBeInTheDocument());

        const priceCell = screen.getByText(/15\.000/);
        expect(priceCell.textContent).toMatch(/US\$/);
        expect(priceCell.textContent).not.toMatch(/ARS/);
    });

    it('a 1500000-centavos ARS package reads as 15.000, not 1.500.000', async () => {
        queries.packages.mockReturnValue(page({ items: [packageRow({})], total: 1 }));
        queries.togglePackage.mockImplementation(hooksEmpty);

        render(
            <Wrapper>
                <SponsorshipPackagesTab />
            </Wrapper>
        );

        await waitFor(() => expect(screen.getByText('Paquete Oro')).toBeInTheDocument());

        const priceCell = screen.getByText(/15\.000/);
        expect(priceCell.textContent).not.toMatch(/1\.500\.000/);
    });

    it('a USD package keeps its own currency and prints the dollar sign', async () => {
        queries.packages.mockReturnValue(
            page({ items: [packageRow({ id: 'pkg-2', priceCurrency: 'USD' })], total: 1 })
        );
        queries.togglePackage.mockImplementation(hooksEmpty);

        render(
            <Wrapper>
                <SponsorshipPackagesTab />
            </Wrapper>
        );

        await waitFor(() => expect(screen.getByText(/15\.000/)).toBeInTheDocument());

        const priceCell = screen.getByText(/15\.000/);
        expect(priceCell.textContent).toMatch(/US\$/);
        expect(priceCell.textContent).not.toMatch(/ARS/);
    });
});
