import { EditIcon } from '@repo/icons';
import { type CommercialProposalOptions, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { ProposalFormLine } from '@/features/billing-proposals/lib/proposal-form-line';
import {
    getProposalNumericText,
    type ProposalNumericDraft,
    type ProposalNumericField
} from '@/features/billing-proposals/lib/proposal-form-numbers';
import { useTranslations } from '@/hooks/use-translations';
import { ProposalNumberInput } from './ProposalNumberInput';

/** Props for one line's commercial limit controls. */
export interface ProposalLineLimitsProps {
    readonly numericDrafts?: readonly ProposalNumericDraft[];
    readonly onNumericDraft: (field: ProposalNumericField, text: string) => void;
    readonly line: ProposalFormLine;
    readonly option: CommercialProposalOptions['verticals'][number];
    readonly lineIndex: number;
    readonly errorPath?: string;
    readonly onChange: (key: string, value: number) => void;
}

/** Catalog-keyed numeric and unlimited limit controls. */
export function ProposalLineLimits({
    numericDrafts,
    onNumericDraft,
    line,
    option,
    lineIndex,
    errorPath,
    onChange
}: ProposalLineLimitsProps) {
    const { t } = useTranslations();
    return (
        <section className="space-y-2">
            <h4 className="font-medium">{t('admin-commercial-proposals.builder.lines.limits')}</h4>
            {option.limits.map(({ key, label }) => {
                const current = line.limits.find((entry) => entry.key === key)?.value ?? 0;
                const base = line.baseLimits.find((entry) => entry.key === key)?.value ?? 0;
                const changed = current !== base;
                const unlimited = current >= UNLIMITED_LIMIT_VALUE;
                const index = line.limits.findIndex((entry) => entry.key === key);
                const path = index >= 0 ? `lines.${lineIndex}.limits.${index}` : undefined;
                const hasError = Boolean(
                    path && (errorPath === path || errorPath === `${path}.value`)
                );
                const id = `proposal-${line.vertical}-limit-${key}`;
                return (
                    <div
                        key={key}
                        className="rounded-md border p-3"
                        data-changed={changed || undefined}
                        data-error-path={path}
                    >
                        <div className="mb-2 flex items-center justify-between gap-3">
                            <Label htmlFor={unlimited ? `${id}-toggle` : id}>{label}</Label>
                            {changed ? (
                                <span className="flex items-center gap-1 font-medium text-primary text-xs">
                                    <EditIcon aria-hidden="true" />
                                    {t('admin-commercial-proposals.builder.lines.changed')}
                                </span>
                            ) : null}
                        </div>
                        <div
                            className="flex items-center gap-2"
                            data-error-path={path ? `${path}.value` : undefined}
                        >
                            {unlimited ? (
                                <span className="flex-1 font-medium">
                                    {t('admin-commercial-proposals.builder.lines.unlimited')}
                                </span>
                            ) : (
                                <ProposalNumberInput
                                    draft={getProposalNumericText({
                                        form: { numericDrafts },
                                        field: { kind: 'limit', vertical: line.vertical, key }
                                    })}
                                    onDraftChange={(text) =>
                                        onNumericDraft(
                                            { kind: 'limit', vertical: line.vertical, key },
                                            text
                                        )
                                    }
                                    id={id}
                                    value={current}
                                    invalid={hasError}
                                    onCommit={(value) => {
                                        if (value !== null) onChange(key, value);
                                    }}
                                />
                            )}
                            <Button
                                id={`${id}-toggle`}
                                type="button"
                                variant="outline"
                                aria-invalid={hasError}
                                aria-label={t(
                                    unlimited
                                        ? 'admin-commercial-proposals.builder.lines.setFinite'
                                        : 'admin-commercial-proposals.builder.lines.setUnlimited',
                                    { label }
                                )}
                                onClick={() => onChange(key, unlimited ? 0 : UNLIMITED_LIMIT_VALUE)}
                            >
                                {t(
                                    unlimited
                                        ? 'admin-commercial-proposals.builder.lines.setFinite'
                                        : 'admin-commercial-proposals.builder.lines.setUnlimited',
                                    { label }
                                )}
                            </Button>
                        </div>
                    </div>
                );
            })}
        </section>
    );
}
