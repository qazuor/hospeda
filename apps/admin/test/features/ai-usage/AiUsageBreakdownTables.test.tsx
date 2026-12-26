import type { AiUsageByFeatureModelRow, AiUsageByProviderRow } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiUsageByFeatureModelTable } from '@/features/ai-usage/components/AiUsageByFeatureModelTable';
import { AiUsageByFeatureTable } from '@/features/ai-usage/components/AiUsageByFeatureTable';
import { AiUsageByProviderTable } from '@/features/ai-usage/components/AiUsageByProviderTable';
import { AiUsageFeatureModelChart } from '@/features/ai-usage/components/AiUsageFeatureModelChart';
import type { AiUsageDailySearch } from '@/features/ai-usage/types';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));

const metrics = { calls: 12, tokensIn: 34, tokensOut: 56, costMicroUsd: 180_000 };
const providers = [
    { ...metrics, provider: 'openai' },
    { ...metrics, provider: 'anthropic', costMicroUsd: 250_000 }
] satisfies AiUsageByProviderRow[];
const pairs = [
    { ...metrics, feature: 'chat', model: 'gpt-4o-mini' },
    { ...metrics, feature: 'summary', model: 'claude-haiku' }
] satisfies AiUsageByFeatureModelRow[];
const search: AiUsageDailySearch = { page: 2, pageSize: 20, year: 2026, month: 8, model: 'gpt' };
const pairCaption = 'admin-pages.ai.usage.a11y.tableByFeatureModel';

function Breakdown({ filters }: { readonly filters: AiUsageDailySearch }) {
    return (
        <>
            <AiUsageByFeatureTable search={filters} />
            <AiUsageByFeatureModelTable search={filters} />
            <AiUsageFeatureModelChart search={filters} />
        </>
    );
}

describe('AI usage breakdown tables', () => {
    beforeEach(() => {
        fetchApi.mockImplementation(async ({ path }: { readonly path: string }) => {
            const items = path.includes('/by-provider?') ? providers : pairs;
            return {
                data: {
                    success: true,
                    data: { items, pagination: { page: 1, pageSize: 100, total: 2, totalPages: 1 } }
                }
            };
        });
    });

    it('renders providers in server order and keeps metric alignment and cost emphasis', async () => {
        const client = new QueryClient();
        render(
            <QueryClientProvider client={client}>
                <AiUsageByProviderTable search={search} />
            </QueryClientProvider>
        );
        const table = await screen.findByRole('table');
        const rows = within(table).getAllByRole('row').slice(1);
        const cells = rows.map((row) => within(row).getAllByRole('cell'));

        expect(cells.map((row) => row.map((cell) => cell.textContent))).toEqual([
            ['openai', '12', '34', '56', '$0.18'],
            ['anthropic', '12', '34', '56', '$0.25']
        ]);
        for (const row of cells) {
            for (const cell of row.slice(1)) expect(cell).toHaveClass('text-right', 'tabular-nums');
            expect(row.at(-1)).toHaveClass('font-medium');
        }
    });

    it('shows feature/model pairs and shares one request with the chart across model edits', async () => {
        const client = new QueryClient();
        const view = render(
            <QueryClientProvider client={client}>
                <Breakdown filters={search} />
            </QueryClientProvider>
        );
        const table = await screen.findByRole('table', {
            name: pairCaption
        });
        const rows = within(table).getAllByRole('row').slice(1);
        expect(
            rows.map((row) =>
                within(row)
                    .getAllByRole('cell')
                    .map((cell) => cell.textContent)
            )
        ).toEqual([
            ['chat', 'gpt-4o-mini', '12', '34', '56', '$0.18'],
            ['summary', 'claude-haiku', '12', '34', '56', '$0.18']
        ]);
        expect(fetchApi).toHaveBeenCalledTimes(1);

        view.rerender(
            <QueryClientProvider client={client}>
                <Breakdown filters={{ ...search, model: 'claude' }} />
            </QueryClientProvider>
        );
        expect(screen.getByRole('table', { name: pairCaption })).toBe(table);
        expect(fetchApi).toHaveBeenCalledTimes(1);
    });
});
