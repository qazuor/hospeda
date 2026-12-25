/**
 * Month summary of the estimated WhatsApp spend (HOS-3020).
 */
import type { WhatsAppSpendStatus } from '@repo/schemas';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { formatUsd } from '../format';

export function WhatsAppSpendSummary({ status }: { readonly status: WhatsAppSpendStatus }) {
    const { t, locale } = useTranslations();
    const usd = (microUsd: number) => formatUsd({ microUsd, locale });

    return (
        <Card data-testid="whatsapp-spend-summary">
            <CardHeader>
                <CardTitle>
                    {t('admin-pages.whatsappSpend.summary.title').replace(
                        '{{month}}',
                        status.month
                    )}
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <p className="font-bold text-3xl">{usd(status.estimatedSpendMicroUsd)}</p>
                <p className="text-muted-foreground text-sm">
                    {t('admin-pages.whatsappSpend.summary.estimateNote')}
                </p>
                {status.unpricedMessages > 0 && (
                    <p
                        className="text-destructive text-sm"
                        role="alert"
                    >
                        {t('admin-pages.whatsappSpend.summary.unpriced').replace(
                            '{{count}}',
                            String(status.unpricedMessages)
                        )}
                    </p>
                )}
                {status.categories.length === 0 ? (
                    <p className="text-sm">{t('admin-pages.whatsappSpend.summary.none')}</p>
                ) : (
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-left text-muted-foreground">
                                <th>{t('admin-pages.whatsappSpend.summary.category')}</th>
                                <th>{t('admin-pages.whatsappSpend.summary.messages')}</th>
                                <th>{t('admin-pages.whatsappSpend.summary.price')}</th>
                                <th>{t('admin-pages.whatsappSpend.summary.spend')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {status.categories.map((row) => (
                                <tr key={row.category}>
                                    <td>{row.category}</td>
                                    <td>{row.messages}</td>
                                    <td>
                                        {row.priceMicroUsd === null ? '-' : usd(row.priceMicroUsd)}
                                    </td>
                                    <td>{usd(row.spendMicroUsd)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
                {status.alerts.length > 0 && (
                    <div>
                        <h3 className="font-medium text-sm">
                            {t('admin-pages.whatsappSpend.summary.alerts')}
                        </h3>
                        <ul className="list-disc pl-5 text-sm">
                            {status.alerts.map((alert) => (
                                <li key={alert.thresholdMicroUsd}>
                                    {alert.thresholdMicroUsd === 0
                                        ? t('admin-pages.whatsappSpend.summary.unpricedAlert')
                                        : usd(alert.thresholdMicroUsd)}
                                    {' · '}
                                    {new Intl.DateTimeFormat(locale, {
                                        dateStyle: 'medium'
                                    }).format(new Date(alert.triggeredAt))}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
