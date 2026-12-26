import { formatMicroUsd } from '@repo/utils';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { AiUsageBlockState } from './AiUsageBlockState';

type Metrics = { calls: number; tokensIn: number; tokensOut: number; costMicroUsd: number };
type Group = 'byFeature' | 'byModel' | 'byProvider' | 'featureModel';
type Column<Row> = Readonly<{
    label:
        | 'colFeature'
        | 'colModel'
        | 'colProvider'
        | 'colCalls'
        | 'colTokensIn'
        | 'colTokensOut'
        | 'colEstCost'
        | 'colCostPer1k';
    className: string;
    numeric?: boolean;
    value: (row: Row) => string;
}>;

const metrics: readonly Column<Metrics>[] = [
    {
        label: 'colCalls',
        className: 'tabular-nums',
        numeric: true,
        value: (row) => row.calls.toLocaleString()
    },
    {
        label: 'colTokensIn',
        className: 'tabular-nums',
        numeric: true,
        value: (row) => row.tokensIn.toLocaleString()
    },
    {
        label: 'colTokensOut',
        className: 'tabular-nums',
        numeric: true,
        value: (row) => row.tokensOut.toLocaleString()
    },
    {
        label: 'colEstCost',
        className: 'font-medium tabular-nums',
        numeric: true,
        value: (row) => formatMicroUsd(row.costMicroUsd)
    }
];

const captions = {
    byFeature: 'tableByFeature',
    byModel: 'tableByModel',
    byProvider: 'tableByProvider',
    featureModel: 'tableByFeatureModel'
} as const;

/** Displays ordered usage rows with configurable grouping columns and shared metrics. */
export function AiUsageTable<Row extends Metrics>({
    groupLabel,
    rows,
    columns,
    trailingColumns = [],
    rowKey,
    isLoading,
    isError
}: Readonly<{
    groupLabel: Group;
    rows: readonly Row[];
    columns: readonly Column<Row>[];
    trailingColumns?: readonly Column<Row>[];
    rowKey: (row: Row) => string;
    isLoading: boolean;
    isError: boolean;
}>) {
    const { t, tPlural } = useTranslations();
    const prefix = `admin-pages.ai.usage.${groupLabel}` as const;
    const status = isLoading ? 'loading' : isError ? 'error' : rows.length === 0 ? 'empty' : null;
    const statusKey = status === 'error' ? 'loadError' : status;
    const description = statusKey
        ? t(`${prefix}.${statusKey}`)
        : tPlural(`${prefix}.desc`, rows.length);
    const allColumns = [...columns, ...metrics, ...trailingColumns];

    return (
        <Card>
            <CardHeader>
                <CardTitle>
                    {groupLabel === 'featureModel'
                        ? t('admin-pages.ai.usage.featureModel.tableTitle')
                        : t(`admin-pages.ai.usage.${groupLabel}.title`)}
                </CardTitle>
                <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent>
                {status ? (
                    <AiUsageBlockState
                        status={status}
                        title={description}
                        hint={
                            status === 'error'
                                ? t(`${prefix}.loadErrorHint`)
                                : status === 'empty'
                                  ? t(`${prefix}.emptyHint`)
                                  : undefined
                        }
                    />
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <caption className="sr-only">
                                {t(`admin-pages.ai.usage.a11y.${captions[groupLabel]}`)}
                            </caption>
                            <thead>
                                <tr className="border-b">
                                    {allColumns.map(({ label, numeric }) => (
                                        <th
                                            key={label}
                                            scope="col"
                                            className={`px-4 py-3 font-medium ${numeric ? 'text-right' : 'text-left'}`}
                                        >
                                            {t(`admin-pages.ai.usage.table.${label}`)}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row) => (
                                    <tr
                                        key={rowKey(row)}
                                        className="border-b hover:bg-muted/50"
                                    >
                                        {allColumns.map(({ label, className, numeric, value }) => (
                                            <td
                                                key={label}
                                                className={`px-4 py-3 ${numeric ? 'text-right' : ''} ${className}`}
                                            >
                                                {value(row)}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
