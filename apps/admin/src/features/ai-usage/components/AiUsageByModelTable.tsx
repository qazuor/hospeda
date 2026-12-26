import { formatMicroUsd } from '@repo/utils';
import { useAiUsageByModelQuery } from '@/features/ai-usage/hooks';
import type { AiUsageDailySearch } from '@/features/ai-usage/types';
import { AiUsageTable } from './AiUsageTable';

/** Displays the model breakdown, including estimated cost per thousand tokens. */
export function AiUsageByModelTable({ search }: Readonly<{ search: AiUsageDailySearch }>) {
    // Match the page size used by the totals card so both share the cached rows.
    const { data, isLoading, isError } = useAiUsageByModelQuery({ ...search, pageSize: 100 });
    return (
        <AiUsageTable
            groupLabel="byModel"
            rows={data?.items ?? []}
            columns={[
                { label: 'colModel', className: 'font-mono text-xs', value: (row) => row.model }
            ]}
            trailingColumns={[
                {
                    label: 'colCostPer1k',
                    numeric: true,
                    className: 'text-muted-foreground tabular-nums',
                    value: (row) => {
                        const tokens = row.tokensIn + row.tokensOut;
                        return tokens === 0
                            ? '—'
                            : formatMicroUsd((row.costMicroUsd / tokens) * 1000);
                    }
                }
            ]}
            rowKey={(row) => row.model}
            isLoading={isLoading}
            isError={isError}
        />
    );
}
