import type { CommercialProposalOptions } from '@repo/schemas';
import { useEffect, useRef } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ProposalFormLine } from '@/features/billing-proposals/lib/proposal-form-line';
import { useTranslations } from '@/hooks/use-translations';

type VerticalOption = CommercialProposalOptions['verticals'][number];

/** Props for one line's complement controls. */
export interface ProposalLineComplementsProps {
    readonly line: ProposalFormLine;
    readonly option: VerticalOption;
    readonly lineIndex: number;
    readonly errorPath?: string;
    readonly onAdd: (addonVersionId: string) => void;
    readonly onQuantityChange: (addonVersionId: string, quantity: number) => void;
}

/** Complement selector and quantity controls. */
export function ProposalLineComplements({
    line,
    option,
    lineIndex,
    errorPath,
    onAdd,
    onQuantityChange
}: ProposalLineComplementsProps) {
    const { t } = useTranslations();
    const errorRef = useRef<HTMLInputElement>(null);
    const available = option.complements.filter(
        (entry) =>
            !line.complements.some((current) => current.addonVersionId === entry.addonVersionId)
    );
    useEffect(() => {
        errorRef.current?.focus();
    });
    return (
        <section className="space-y-2">
            <h4 className="font-medium">
                {t('admin-commercial-proposals.builder.lines.complements')}
            </h4>
            {available.length > 0 ? (
                <select
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    aria-label={t('admin-commercial-proposals.builder.lines.addComplement')}
                    value=""
                    onChange={(event) => event.target.value && onAdd(event.target.value)}
                >
                    <option value="">
                        {t('admin-commercial-proposals.builder.lines.addComplement')}
                    </option>
                    {available.map((entry) => (
                        <option
                            key={entry.addonVersionId}
                            value={entry.addonVersionId}
                        >
                            {entry.name}
                        </option>
                    ))}
                </select>
            ) : null}
            {line.complements.map((current, complementIndex) => {
                const catalog = option.complements.find(
                    (entry) => entry.addonVersionId === current.addonVersionId
                );
                if (!catalog) return null;
                const path = `lines.${lineIndex}.complements.${complementIndex}`;
                return (
                    <div
                        key={current.addonVersionId}
                        className="rounded-md border p-3"
                        data-error={errorPath === path || undefined}
                    >
                        <div className="flex items-center justify-between gap-3">
                            <div>
                                <Label htmlFor={`${path}.quantity`}>{catalog.name}</Label>
                                {catalog.scope === 'LISTING' ? (
                                    <p className="text-muted-foreground text-sm">
                                        {t('admin-commercial-proposals.builder.lines.allListings', {
                                            vertical: line.vertical
                                        })}
                                    </p>
                                ) : null}
                            </div>
                            <Input
                                ref={errorPath === path ? errorRef : undefined}
                                id={`${path}.quantity`}
                                className="w-24"
                                type="number"
                                min={1}
                                value={current.quantity}
                                disabled={!catalog.allowsQuantity}
                                aria-label={t('admin-commercial-proposals.builder.lines.quantity', {
                                    label: catalog.name
                                })}
                                aria-invalid={errorPath === path}
                                onChange={(event) =>
                                    onQuantityChange(
                                        current.addonVersionId,
                                        Number(event.target.value)
                                    )
                                }
                            />
                        </div>
                    </div>
                );
            })}
        </section>
    );
}
