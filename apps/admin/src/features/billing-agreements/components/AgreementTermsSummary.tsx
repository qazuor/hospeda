import type { AdminAgreementLine, AdminAgreementVersion } from '@repo/schemas';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PROPOSAL_VERTICAL_KEYS } from '@/features/billing-proposals/lib/proposal-vertical-labels';
import { useTranslations } from '@/hooks/use-translations';
import { formatAgreementAmount } from '../lib/agreement-format';

/** The terms of one version of an agreement: lines, free items, price and collection term. */
export function AgreementTermsSummary({ version }: { readonly version: AdminAgreementVersion }) {
    const { t, tPlural } = useTranslations();
    const facts = [
        {
            label: t('admin-billing.agreements.terms.paymentMethod'),
            value: t(`admin-billing.agreements.paymentMethod.${version.paymentMethod}`)
        },
        {
            label: t('admin-billing.agreements.terms.amount'),
            value: formatAgreementAmount({ amountMinor: version.amountMinor })
        },
        {
            label: t('admin-billing.agreements.terms.cycle'),
            value: t(`admin-billing.subscriptionAdmin.cycles.${version.cycle}`)
        }
    ];
    // CARD carries grace days; MANUAL has none, its term is the calendar (D29).
    const term =
        version.paymentMethod === 'MANUAL'
            ? {
                  label: t('admin-billing.agreements.terms.calendar'),
                  value: t('admin-billing.agreements.terms.calendarRule')
              }
            : version.graceDays === null
              ? null
              : {
                    label: t('admin-billing.agreements.terms.grace'),
                    value: tPlural('admin-billing.agreements.terms.graceDays', version.graceDays)
                };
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
            <CardContent className="space-y-6">
                {version.lines.map((line) => (
                    <LineTerms
                        key={line.vertical}
                        line={line}
                    />
                ))}
                {version.items.length > 0 && (
                    <div>
                        <h4 className="font-medium text-sm">
                            {t('admin-billing.agreements.terms.items')}
                        </h4>
                        <ol className="list-decimal break-words pl-5 text-sm">
                            {/* Two items may repeat their text, and the list never reorders. */}
                            {version.items.map((item, index) => (
                                <li key={String(index)}>{item}</li>
                            ))}
                        </ol>
                    </div>
                )}
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {[...facts, ...(term ? [term] : [])].map(({ label, value }) => (
                        <div key={label}>
                            <dt className="text-muted-foreground text-sm">{label}</dt>
                            <dd className="font-medium">{value}</dd>
                        </div>
                    ))}
                </dl>
            </CardContent>
        </Card>
    );
}

/** One vertical: its private plan and the complements, by the name the customer reads. */
function LineTerms({ line }: { readonly line: AdminAgreementLine }) {
    const { t } = useTranslations();
    return (
        <section className="space-y-2 rounded-md border p-4">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{t(PROPOSAL_VERTICAL_KEYS[line.vertical])}</h3>
                <Badge variant="outline">
                    {line.planName.trim() || t('admin-billing.agreements.terms.unnamedPlan')}
                </Badge>
            </div>
            {line.complements.length > 0 && (
                <div>
                    <h4 className="font-medium text-sm">
                        {t('admin-billing.agreements.terms.complements')}
                    </h4>
                    <ul className="list-disc pl-5 text-sm">
                        {line.complements.map(({ addonVersionId, name, quantity }) => {
                            const label =
                                name.trim() ||
                                t('admin-billing.agreements.terms.unnamedComplement');
                            return (
                                <li key={addonVersionId}>
                                    {quantity > 1 ? `${label} × ${quantity}` : label}
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}
        </section>
    );
}
