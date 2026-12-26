import { EditIcon } from '@repo/icons';
import type { CommercialProposalOptions } from '@repo/schemas';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { ProposalFormLine } from '@/features/billing-proposals/lib/proposal-form-line';
import {
    getProposalNumericText,
    type ProposalNumericDraft,
    type ProposalNumericField
} from '@/features/billing-proposals/lib/proposal-form-numbers';
import { useTranslations } from '@/hooks/use-translations';
import { ProposalNumberInput } from './ProposalNumberInput';

type VerticalOption = CommercialProposalOptions['verticals'][number];

/** Props for one line's commercial entitlement controls. */
export interface ProposalLineEntitlementsProps {
    readonly numericDrafts?: readonly ProposalNumericDraft[];
    readonly onNumericDraft: (field: ProposalNumericField, text: string) => void;
    readonly line: ProposalFormLine;
    readonly option: VerticalOption;
    readonly lineIndex: number;
    readonly errorPath?: string;
    readonly onToggle: (key: string, enabled: boolean) => void;
    readonly onQuotaChange: (key: string, quota: number | null) => void;
}

/** One stable catalog list: collapsing and adjustment changes never reparent a row. */
export function ProposalLineEntitlements({
    numericDrafts,
    onNumericDraft,
    line,
    option,
    lineIndex,
    errorPath,
    onToggle,
    onQuotaChange
}: ProposalLineEntitlementsProps) {
    const { t } = useTranslations();
    const [expanded, setExpanded] = useState(false);
    const [activeKey, setActiveKey] = useState<string | null>(null);
    return (
        <section className="space-y-2">
            <h4 className="font-medium">
                {t('admin-commercial-proposals.builder.lines.features')}
            </h4>
            {option.entitlements.length > 4 ? (
                <Button
                    type="button"
                    variant="ghost"
                    aria-expanded={expanded}
                    onClick={() => setExpanded(!expanded)}
                >
                    {t('admin-commercial-proposals.builder.lines.moreFeatures')}
                </Button>
            ) : null}
            {option.entitlements.map((entry, catalogIndex) => {
                const current = line.entitlements.find(({ key }) => key === entry.key);
                const base = line.baseEntitlements.find(({ key }) => key === entry.key);
                const changed =
                    current?.quota !== base?.quota || Boolean(current) !== Boolean(base);
                const index = line.entitlements.findIndex(({ key }) => key === entry.key);
                const path = `lines.${lineIndex}.entitlements.${index >= 0 ? index : entry.key}`;
                const hasError = Boolean(
                    path && (errorPath === path || errorPath?.startsWith(`${path}.`))
                );
                const id = `proposal-${line.vertical}-entitlement-${entry.key}`;
                return (
                    <div
                        key={entry.key}
                        hidden={
                            catalogIndex >= 4 &&
                            !expanded &&
                            !changed &&
                            !hasError &&
                            activeKey !== entry.key
                        }
                        className="rounded-md border p-3"
                        data-changed={changed || undefined}
                    >
                        <div
                            className="flex items-center justify-between gap-3"
                            data-error-path={entry.metered && !current ? `${path}.quota` : path}
                        >
                            <Label htmlFor={`${id}-enabled`}>{entry.label}</Label>
                            <div className="flex items-center gap-2">
                                {changed ? (
                                    <span className="flex items-center gap-1 font-medium text-primary text-xs">
                                        <EditIcon aria-hidden="true" />
                                        {t('admin-commercial-proposals.builder.lines.changed')}
                                    </span>
                                ) : null}
                                <Switch
                                    onFocus={() => setActiveKey(entry.key)}
                                    id={`${id}-enabled`}
                                    checked={Boolean(current)}
                                    aria-invalid={hasError}
                                    onCheckedChange={(enabled) => onToggle(entry.key, enabled)}
                                />
                            </div>
                        </div>
                        {entry.metered && current ? (
                            <div
                                className="mt-2"
                                data-error-path={`${path}.quota`}
                            >
                                <ProposalNumberInput
                                    draft={getProposalNumericText({
                                        form: { numericDrafts },
                                        field: {
                                            kind: 'quota',
                                            vertical: line.vertical,
                                            key: entry.key
                                        }
                                    })}
                                    onDraftChange={(text) =>
                                        onNumericDraft(
                                            {
                                                kind: 'quota',
                                                vertical: line.vertical,
                                                key: entry.key
                                            },
                                            text
                                        )
                                    }
                                    id={`${id}-quota`}
                                    onFocus={() => setActiveKey(entry.key)}
                                    value={current.quota}
                                    nullable
                                    label={t('admin-commercial-proposals.builder.lines.quota', {
                                        label: entry.label
                                    })}
                                    invalid={hasError}
                                    onCommit={(quota) => onQuotaChange(entry.key, quota)}
                                />
                            </div>
                        ) : null}
                    </div>
                );
            })}
        </section>
    );
}
