import { useAiUsageByFeatureModelQuery } from '@/features/ai-usage/hooks';
import type { AiUsageDailySearch } from '@/features/ai-usage/types';
import { AiUsageTable } from './AiUsageTable';

/** Displays the feature/model pairs in server order. */
export function AiUsageByFeatureModelTable({ search }: Readonly<{ search: AiUsageDailySearch }>) {
    const { data, isLoading, isError } = useAiUsageByFeatureModelQuery({
        ...search,
        page: 1,
        pageSize: 100
    });
    return (
        <AiUsageTable
            groupLabel="featureModel"
            rows={data?.items ?? []}
            columns={[
                {
                    label: 'colFeature',
                    className: 'font-mono text-xs',
                    value: (row) => row.feature
                },
                { label: 'colModel', className: 'font-mono text-xs', value: (row) => row.model }
            ]}
            rowKey={(row) => `${row.feature}:${row.model}`}
            isLoading={isLoading}
            isError={isError}
        />
    );
}
