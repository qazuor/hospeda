import type { AdminAgreementVersion } from '@repo/schemas';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { formatAgreementAmount } from '../lib/agreement-format';

/** Recovered from 25f9cd06c7: immutable terms, complements and free items. */
export function AgreementTermsSummary({ version }: { readonly version: AdminAgreementVersion }) {
    const { t, tPlural } = useTranslations();
    return (
        <Card
            role="region"
            aria-label={t('admin-billing.agreements.terms.title', {
                version: version.versionNumber
            })}
        >
            <CardHeader>
                <CardTitle>
                    {t('admin-billing.agreements.terms.title', { version: version.versionNumber })}
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                {version.lines.map((line) => (
                    <section
                        key={line.vertical}
                        className="rounded border p-4"
                    >
                        <h3 className="font-semibold">
                            {t(`admin-billing.subscriptionAdmin.verticals.${line.vertical}`)}
                        </h3>
                        <p>
                            {line.planName.trim() ||
                                t('admin-billing.agreements.terms.unnamedPlan')}
                        </p>
                        {line.complements.length > 0 && (
                            <>
                                <h4>{t('admin-billing.agreements.terms.complements')}</h4>
                                <ul className="list-disc pl-5">
                                    {line.complements.map((item) => (
                                        <li key={item.addonVersionId}>
                                            {item.name.trim() ||
                                                t(
                                                    'admin-billing.agreements.terms.unnamedComplement'
                                                )}
                                            {item.quantity > 1 ? ` × ${item.quantity}` : ''}
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}
                    </section>
                ))}
                {version.items.length > 0 && (
                    <section>
                        <h3>{t('admin-billing.agreements.terms.items')}</h3>
                        <ol className="list-decimal pl-5">
                            {version.items.map((item, index) => (
                                <li key={String(index)}>{item}</li>
                            ))}
                        </ol>
                    </section>
                )}
                <dl className="grid gap-3 sm:grid-cols-2">
                    <div>
                        <dt>{t('admin-billing.agreements.terms.paymentMethod')}</dt>
                        <dd>
                            {t(`admin-billing.agreements.paymentMethod.${version.paymentMethod}`)}
                        </dd>
                    </div>
                    <div>
                        <dt>{t('admin-billing.agreements.terms.amount')}</dt>
                        <dd>{formatAgreementAmount({ amountMinor: version.amountMinor })}</dd>
                    </div>
                    <div>
                        <dt>{t('admin-billing.agreements.terms.cycle')}</dt>
                        <dd>{t(`admin-billing.subscriptionAdmin.cycles.${version.cycle}`)}</dd>
                    </div>
                    {version.paymentMethod === 'MANUAL' ? (
                        <div>
                            <dt>{t('admin-billing.agreements.terms.calendar')}</dt>
                            <dd>{t('admin-billing.agreements.terms.calendarRule')}</dd>
                        </div>
                    ) : (
                        version.graceDays !== null && (
                            <div>
                                <dt>{t('admin-billing.agreements.terms.grace')}</dt>
                                <dd>
                                    {tPlural(
                                        'admin-billing.agreements.terms.graceDays',
                                        version.graceDays
                                    )}
                                </dd>
                            </div>
                        )
                    )}
                </dl>
            </CardContent>
        </Card>
    );
}
