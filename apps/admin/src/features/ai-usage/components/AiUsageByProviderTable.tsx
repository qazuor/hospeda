import { useAiUsageByProviderQuery } from '@/features/ai-usage/hooks';
import type { AiUsageDailySearch } from '@/features/ai-usage/types';
import { AiUsageTable } from './AiUsageTable';

/** Displays the provider breakdown in server order. */
export function AiUsageByProviderTable({ search }: Readonly<{ search: AiUsageDailySearch }>) {
    const { data, isLoading, isError } = useAiUsageByProviderQuery(search);
    return (
        <AiUsageTable
            groupLabel="byProvider"
            rows={data?.items ?? []}
            columns={[
                {
                    label: 'colProvider',
                    className: 'font-medium capitalize',
                    value: (row) => row.provider
                }
            ]}
            rowKey={(row) => row.provider}
            isLoading={isLoading}
            isError={isError}
        />
    );
}
