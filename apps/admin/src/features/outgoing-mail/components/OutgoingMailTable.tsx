import { useTranslations } from '@/hooks/use-translations';
import { formatDateWithTime } from '@/lib/format-helpers';
import type { MailRow } from '../hooks';
import { mailSourceKeys, mailStatusKeys } from '../status-labels';

const columns = ['template', 'subject', 'recipient', 'origin', 'date', 'state'] as const;

/** Renders safe mail metadata in API order, without exposing row identifiers. */
export function OutgoingMailTable({
    rows,
    stale,
    onOpen
}: {
    readonly rows: readonly MailRow[];
    readonly stale: boolean;
    readonly onOpen: (id: string) => void;
}) {
    const { t, tPlural } = useTranslations();
    return (
        <div
            className="overflow-x-auto rounded-lg border"
            aria-busy={stale}
        >
            <table className="w-full text-left text-sm">
                <thead className="bg-muted">
                    <tr>
                        {columns.map((key) => (
                            <th
                                key={key}
                                scope="col"
                                className="p-3"
                            >
                                {t(`admin-pages.outgoingMail.columns.${key}`)}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => (
                        <tr
                            key={row.id}
                            className={stale ? 'border-t opacity-50' : 'border-t'}
                        >
                            <td className="p-3">
                                <button
                                    type="button"
                                    className="text-primary underline disabled:no-underline"
                                    disabled={stale}
                                    onClick={() => onOpen(row.id)}
                                >
                                    {row.templateName}
                                </button>
                            </td>
                            <td className="p-3">
                                {row.subject ?? t('admin-pages.outgoingMail.noData')}
                            </td>
                            <td className="p-3">{row.recipient}</td>
                            <td className="p-3">{t(mailSourceKeys[row.source])}</td>
                            <td className="p-3">
                                {formatDateWithTime({ date: row.createdAt, locale: 'es-AR' })}
                            </td>
                            <td className="p-3">
                                {t(mailStatusKeys[row.status])}
                                {row.status === 'sent' && (
                                    <div className="text-muted-foreground">
                                        {t('admin-pages.outgoingMail.sentHelp')}
                                    </div>
                                )}
                                {(row.status === 'waiting' || row.status === 'retrying') && (
                                    <div className="text-muted-foreground">
                                        {row.attempts === null
                                            ? t('admin-pages.outgoingMail.noData')
                                            : tPlural(
                                                  'admin-pages.outgoingMail.attempts',
                                                  row.attempts
                                              )}
                                    </div>
                                )}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
