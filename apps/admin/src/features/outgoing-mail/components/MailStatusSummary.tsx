import { Link } from '@tanstack/react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { useOutgoingMailSummary } from '../hooks';
import { mailStatusKeys } from '../status-labels';

const metrics = ['sent', 'delivered', 'bounced', 'blocked', 'failed'] as const;
const providerKeys = {
    ok: 'admin-pages.outgoingMail.summary.ok',
    no_notices: 'admin-pages.outgoingMail.summary.noNotices',
    unknown: 'admin-pages.outgoingMail.summary.unknown'
} as const;
const periods = { '24h': 1, '7d': 7 } as const;
const periodKeys = {
    '24h': 'admin-pages.outgoingMail.summary.day',
    '7d': 'admin-pages.outgoingMail.summary.week'
} as const;

/** Displays local sending and delivery figures without blocking the mail list. */
export function MailStatusSummary() {
    const { t } = useTranslations();
    const query = useOutgoingMailSummary();
    const summary = query.isError ? undefined : query.data;
    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-pages.outgoingMail.summary.title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                <p>
                    {t(
                        summary
                            ? providerKeys[summary.provider.state]
                            : query.isPending
                              ? 'admin-pages.outgoingMail.summary.loading'
                              : 'admin-pages.outgoingMail.noData'
                    )}
                </p>
                {summary?.windows.map((window) => {
                    const toDate = summary.asOf;
                    const fromDate = toDate
                        ? new Date(
                              Date.parse(toDate) - periods[window.period] * 86_400_000
                          ).toISOString()
                        : undefined;
                    return (
                        <div key={window.period}>
                            <h3 className="font-medium">{t(periodKeys[window.period])}</h3>
                            <ul className="flex flex-wrap gap-x-4 gap-y-1">
                                {metrics.map((status) => {
                                    const count = window[status];
                                    const label = `${t(mailStatusKeys[status])}: ${count === null ? t('admin-pages.outgoingMail.noData') : count.toLocaleString('es-AR')}`;
                                    return (
                                        <li key={status}>
                                            {count !== null && fromDate && toDate ? (
                                                <Link
                                                    className="text-primary underline"
                                                    to="/comunicacion/correo-saliente"
                                                    search={{ status, fromDate, toDate }}
                                                >
                                                    {label}
                                                </Link>
                                            ) : (
                                                label
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    );
                })}
            </CardContent>
        </Card>
    );
}
