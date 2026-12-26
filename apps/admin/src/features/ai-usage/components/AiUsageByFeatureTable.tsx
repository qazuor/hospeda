import type { AiUsageByFeatureModelRow } from '@repo/schemas';
import { useAiUsageByFeatureModelQuery } from '@/features/ai-usage/hooks';
import type { AiUsageDailySearch } from '@/features/ai-usage/types';
import { AiUsageTable } from './AiUsageTable';

function groupByFeature({ rows }: { rows: readonly AiUsageByFeatureModelRow[] }) {
    const groups = new Map<string, Omit<AiUsageByFeatureModelRow, 'model'>>();
    for (const row of rows) {
        const previous = groups.get(row.feature);
        groups.set(row.feature, {
            feature: row.feature,
            calls: row.calls + (previous?.calls ?? 0),
            tokensIn: row.tokensIn + (previous?.tokensIn ?? 0),
            tokensOut: row.tokensOut + (previous?.tokensOut ?? 0),
            costMicroUsd: row.costMicroUsd + (previous?.costMicroUsd ?? 0)
        });
    }
    return [...groups.values()].sort((a, b) => b.costMicroUsd - a.costMicroUsd);
}

/** Aggregates feature/model rows into a cost-ordered feature breakdown. */
export function AiUsageByFeatureTable({ search }: Readonly<{ search: AiUsageDailySearch }>) {
    const { data, isLoading, isError } = useAiUsageByFeatureModelQuery({
        year: search.year,
        month: search.month,
        since: search.since,
        until: search.until,
        userId: search.userId,
        page: 1,
        pageSize: 100
    });
    return (
        <AiUsageTable
            groupLabel="byFeature"
            rows={groupByFeature({ rows: data?.items ?? [] })}
            columns={[
                { label: 'colFeature', className: 'font-mono text-xs', value: (row) => row.feature }
            ]}
            rowKey={(row) => row.feature}
            isLoading={isLoading}
            isError={isError}
        />
    );
}
