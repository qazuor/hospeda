import {
    type CommercialProposalLine,
    type CommercialProposalVersion,
    isUnlimitedLimit
} from '@repo/schemas';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { formatProposalTotal } from '../../lib/proposal-format';
import { PROPOSAL_VERTICAL_KEYS } from '../../lib/proposal-vertical-labels';

/** What one version quotes: its verticals, items, price and conditions. */
export function ProposalSummary({
    version,
    download
}: {
    readonly version: CommercialProposalVersion;
    /** Button to download the PDF, when there is one. */
    readonly download?: ReactNode;
}) {
    const { t } = useTranslations();
    const { lines, items } = version.content;
    return (
        <Card
            role="region"
            aria-labelledby="proposal-summary-title"
        >
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
                <CardTitle id="proposal-summary-title">
                    {t(
                        version.status === 'DRAFT'
                            ? 'admin-commercial-proposals.detail.draftVersion'
                            : 'admin-commercial-proposals.detail.currentVersion',
                        { version: version.versionNumber }
                    )}
                </CardTitle>
                {download}
            </CardHeader>
            <CardContent className="space-y-6">
                <p className="text-muted-foreground text-sm">
                    {t('admin-commercial-proposals.detail.internalHelp')}
                </p>
                {lines.map((line) => (
                    <LineSummary
                        key={line.vertical}
                        line={line}
                    />
                ))}
                {items.length > 0 && (
                    <TextList
                        title={t('admin-commercial-proposals.builder.items.title')}
                        // Two items may repeat their text, and the list never reorders.
                        entries={items.map((text, index) => ({ key: String(index), text }))}
                    />
                )}
                <dl className="grid gap-4 sm:grid-cols-3">
                    <Fact label={t('admin-commercial-proposals.detail.total')}>
                        {formatProposalTotal({ amountMinor: version.amountMinor })}
                    </Fact>
                    <Fact label={t('admin-commercial-proposals.builder.price.cycle')}>
                        {t(`admin-commercial-proposals.cycle.${version.cycle}`)}
                    </Fact>
                    <Fact label={t('admin-commercial-proposals.builder.price.paymentMethod')}>
                        {t(`admin-commercial-proposals.paymentMethod.${version.paymentMethod}`)}
                    </Fact>
                </dl>
                <div>
                    <h4 className="font-medium text-sm">
                        {t('admin-commercial-proposals.builder.terms.conditions')}
                    </h4>
                    <p
                        className="whitespace-pre-wrap text-sm"
                        lang={version.locale}
                    >
                        {version.conditionsText}
                    </p>
                </div>
            </CardContent>
        </Card>
    );
}

/** One vertical, with the plan it is based on. The plan is only for the staff. */
function LineSummary({ line }: { readonly line: CommercialProposalLine }) {
    const { t } = useTranslations();
    return (
        <section className="space-y-3 rounded-md border p-4">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{t(PROPOSAL_VERTICAL_KEYS[line.vertical])}</h3>
                <Badge variant="outline">
                    {t('admin-commercial-proposals.detail.internalPlan', { plan: line.planName })}
                </Badge>
                {line.adjusted && (
                    <Badge variant="secondary">
                        {t('admin-commercial-proposals.detail.internalAdjusted')}
                    </Badge>
                )}
            </div>
            <TextList
                title={t('admin-commercial-proposals.builder.lines.features')}
                entries={line.entitlements.map(({ key, label, quota }) => ({
                    key,
                    text: quota === null ? label : `${label}: ${quota}`
                }))}
            />
            <TextList
                title={t('admin-commercial-proposals.builder.lines.limits')}
                entries={line.limits.map(({ key, label, value }) => ({
                    key,
                    text: `${label}: ${
                        isUnlimitedLimit({ value })
                            ? t('admin-commercial-proposals.common.unlimited')
                            : value
                    }`
                }))}
            />
            <TextList
                title={t('admin-commercial-proposals.builder.lines.complements')}
                entries={line.complements.map(({ addonVersionId, name, quantity }) => ({
                    key: addonVersionId,
                    text: `${name} × ${quantity}`
                }))}
            />
        </section>
    );
}

function TextList({
    title,
    entries
}: {
    readonly title: string;
    readonly entries: readonly { readonly key: string; readonly text: string }[];
}) {
    if (entries.length === 0) return null;
    return (
        <div>
            <h4 className="font-medium text-sm">{title}</h4>
            <ul className="list-disc pl-5 text-sm">
                {entries.map(({ key, text }) => (
                    <li key={key}>{text}</li>
                ))}
            </ul>
        </div>
    );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
    return (
        <div>
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="font-medium">{children}</dd>
        </div>
    );
}
