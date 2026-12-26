import { type CommercialProposalOptions, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ProposalFormLine } from '@/features/billing-proposals/lib/proposal-form-line';
import { useTranslations } from '@/hooks/use-translations';

type VerticalOption = CommercialProposalOptions['verticals'][number];

/** Props for one line's commercial limit controls. */
export interface ProposalLineLimitsProps {
    readonly line: ProposalFormLine;
    readonly option: VerticalOption;
    readonly lineIndex: number;
    readonly errorPath?: string;
    readonly onChange: (key: string, value: number) => void;
}

/** Numeric and unlimited limit controls with explicit changed text. */
export function ProposalLineLimits({
    line,
    option,
    lineIndex,
    errorPath,
    onChange
}: ProposalLineLimitsProps) {
    const { t } = useTranslations();
    const errorRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        errorRef.current?.focus();
    });
    return (
        <section className="space-y-2">
            <h4 className="font-medium">{t('admin-commercial-proposals.builder.lines.limits')}</h4>
            {option.limits.map(({ key, label }) => {
                const current = line.limits.find((entry) => entry.key === key)?.value ?? 0;
                const limitIndex = line.limits.findIndex((entry) => entry.key === key);
                const base = line.baseLimits.find((entry) => entry.key === key)?.value;
                const changed = current !== base;
                const unlimited = current >= UNLIMITED_LIMIT_VALUE;
                const path = `lines.${lineIndex}.limits.${limitIndex}`;
                return (
                    <div
                        key={key}
                        className="rounded-md border p-3"
                        data-changed={changed || undefined}
                    >
                        <div className="mb-2 flex items-center justify-between gap-3">
                            <Label htmlFor={path}>{label}</Label>
                            {changed ? (
                                <span className="font-medium text-primary text-xs">
                                    {t('admin-commercial-proposals.builder.lines.changed')}
                                </span>
                            ) : null}
                        </div>
                        <div className="flex items-center gap-2">
                            {unlimited ? (
                                <span className="flex-1 font-medium">
                                    {t('admin-commercial-proposals.builder.lines.unlimited')}
                                </span>
                            ) : (
                                <Input
                                    ref={errorPath === path ? errorRef : undefined}
                                    id={path}
                                    type="number"
                                    min={0}
                                    value={current}
                                    aria-invalid={errorPath === path}
                                    onChange={(event) => onChange(key, Number(event.target.value))}
                                />
                            )}
                            <Button
                                type="button"
                                variant="outline"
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
