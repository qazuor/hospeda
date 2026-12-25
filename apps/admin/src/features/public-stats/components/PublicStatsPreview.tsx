import publicEn from '@repo/i18n/locales/en/public-stats.json';
import publicEs from '@repo/i18n/locales/es/public-stats.json';
import publicPt from '@repo/i18n/locales/pt/public-stats.json';
import {
    getPublicStatsRowLabel,
    type PublicStatsLabelLocale,
    type PublicStatsPublicResponse
} from '@repo/schemas';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

/** Props of {@link PublicStatsPreview}. */
export interface PublicStatsPreviewProps {
    readonly view: PublicStatsPublicResponse | undefined;
    readonly isLoading: boolean;
    readonly isError: boolean;
    readonly copy: {
        readonly previewTitle: string;
        readonly previewHint: string;
        readonly previewEmpty: string;
        readonly previewApproximate: string;
        readonly previewLoading: string;
        readonly previewError: string;
        readonly metrics: Readonly<Record<string, string>>;
    };
    readonly locale: PublicStatsLabelLocale;
}

/** The public page's own copy, so the preview names rows exactly as it does. */
const PUBLIC_COPY_BY_LOCALE = { es: publicEs, en: publicEn, pt: publicPt } as const;

interface PreviewMetric {
    readonly value?: number;
    readonly approximate?: boolean;
    readonly rows?: readonly { readonly key: string; readonly value: number }[];
    readonly points?: readonly unknown[];
}

/**
 * What the public page would show for the form's current (unsaved) config: the
 * `all` scope of the API preview, as plain numbers and row lists. The numbers
 * come from the server, so the admin sees exactly what rounding does.
 */
export function PublicStatsPreview({
    view,
    isLoading,
    isError,
    copy,
    locale
}: PublicStatsPreviewProps) {
    const format = new Intl.NumberFormat(locale);
    const metrics = Object.entries((view?.scopes.all ?? {}) as Record<string, PreviewMetric>);
    return (
        <Card data-testid="public-stats-preview">
            <CardHeader>
                <CardTitle>{copy.previewTitle}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                <p className="text-muted-foreground text-sm">{copy.previewHint}</p>
                {isError && (
                    <p
                        className="text-destructive text-sm"
                        role="alert"
                    >
                        {copy.previewError}
                    </p>
                )}
                {isLoading && (
                    <p className="text-muted-foreground text-sm">{copy.previewLoading}</p>
                )}
                {!isLoading && !isError && metrics.length === 0 && (
                    <p
                        className="text-sm"
                        data-testid="public-stats-preview-empty"
                    >
                        {copy.previewEmpty}
                    </p>
                )}
                <ul className="space-y-2">
                    {metrics.map(([key, metric]) => (
                        <li
                            key={key}
                            data-testid={`public-stats-preview-${key}`}
                            className="text-sm"
                        >
                            <span className="font-medium">{copy.metrics[key] ?? key}</span>
                            {typeof metric.value === 'number' && (
                                <span className="ml-2">
                                    {metric.approximate ? `${copy.previewApproximate} ` : ''}
                                    {format.format(metric.value)}
                                </span>
                            )}
                            {metric.rows && (
                                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                                    {metric.rows.map((row) => (
                                        <li key={row.key}>
                                            {getPublicStatsRowLabel({
                                                metric: key,
                                                key: row.key,
                                                copy: PUBLIC_COPY_BY_LOCALE[locale],
                                                locale
                                            })}
                                            : {format.format(row.value)}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </li>
                    ))}
                </ul>
            </CardContent>
        </Card>
    );
}
