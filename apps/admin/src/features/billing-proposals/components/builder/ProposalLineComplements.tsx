import { DeleteIcon } from '@repo/icons';
import type { CommercialProposalOptions } from '@repo/schemas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { ProposalFormLine } from '@/features/billing-proposals/lib/proposal-form-line';
import {
    getProposalNumericText,
    type ProposalNumericDraft,
    type ProposalNumericField
} from '@/features/billing-proposals/lib/proposal-form-numbers';
import { PROPOSAL_VERTICAL_KEYS } from '@/features/billing-proposals/lib/proposal-vertical-labels';
import { useTranslations } from '@/hooks/use-translations';
import { ProposalNumberInput } from './ProposalNumberInput';
import { ProposalSelect } from './ProposalSelect';

/** Props for one line's complement controls. */
export interface ProposalLineComplementsProps {
    readonly numericDrafts?: readonly ProposalNumericDraft[];
    readonly onNumericDraft: (field: ProposalNumericField, text: string) => void;
    readonly line: ProposalFormLine;
    readonly option: CommercialProposalOptions['verticals'][number];
    readonly lineIndex: number;
    readonly errorPath?: string;
    readonly onAdd: (addonVersionId: string) => void;
    readonly onRemove: (addonVersionId: string) => void;
    readonly onQuantityChange: (addonVersionId: string, quantity: number) => void;
}

/** Complement selection, removal and text-preserving quantity editors. */
export function ProposalLineComplements({
    numericDrafts,
    onNumericDraft,
    line,
    option,
    lineIndex,
    errorPath,
    onAdd,
    onRemove,
    onQuantityChange
}: ProposalLineComplementsProps) {
    const { t } = useTranslations();
    const available = option.complements.filter(
        (entry) =>
            !line.complements.some((current) => current.addonVersionId === entry.addonVersionId)
    );
    return (
        <section className="space-y-2">
            <h4 className="font-medium">
                {t('admin-commercial-proposals.builder.lines.complements')}
            </h4>
            {available.length > 0 ? (
                <ProposalSelect
                    value=""
                    label={t('admin-commercial-proposals.builder.lines.addComplement')}
                    placeholder={t('admin-commercial-proposals.builder.lines.addComplement')}
                    options={available.map((entry) => ({
                        value: entry.addonVersionId,
                        label: entry.name
                    }))}
                    onChange={onAdd}
                />
            ) : null}
            {line.complements.map((current, index) => {
                const catalog = option.complements.find(
                    (entry) => entry.addonVersionId === current.addonVersionId
                );
                const path = `lines.${lineIndex}.complements.${index}`;
                const hasError = errorPath === path || errorPath?.startsWith(`${path}.`);
                const id = `proposal-${line.vertical}-complement-${current.addonVersionId}`;
                const name =
                    catalog?.name ??
                    t('admin-commercial-proposals.builder.lines.unavailableComplement');
                return (
                    <fieldset
                        key={current.addonVersionId}
                        className="rounded-md border p-3"
                        data-error={hasError || undefined}
                        data-error-path={path}
                        tabIndex={-1}
                        aria-label={name}
                        data-focus-container={!catalog?.allowsQuantity || undefined}
                    >
                        <div className="flex items-center justify-between gap-3">
                            <div>
                                <Label htmlFor={`${id}-quantity`}>{name}</Label>
                                {catalog?.scope === 'LISTING' ? (
                                    <p className="text-muted-foreground text-sm">
                                        {t('admin-commercial-proposals.builder.lines.allListings', {
                                            vertical: t(PROPOSAL_VERTICAL_KEYS[line.vertical])
                                        })}
                                    </p>
                                ) : null}
                            </div>
                            <div
                                className="w-24"
                                data-error-path={`${path}.quantity`}
                            >
                                <ProposalNumberInput
                                    draft={getProposalNumericText({
                                        form: { numericDrafts },
                                        field: {
                                            kind: 'quantity',
                                            vertical: line.vertical,
                                            key: current.addonVersionId
                                        }
                                    })}
                                    onDraftChange={(text) =>
                                        onNumericDraft(
                                            {
                                                kind: 'quantity',
                                                vertical: line.vertical,
                                                key: current.addonVersionId
                                            },
                                            text
                                        )
                                    }
                                    id={`${id}-quantity`}
                                    min={1}
                                    value={current.quantity}
                                    disabled={!catalog?.allowsQuantity}
                                    invalid={hasError}
                                    label={t('admin-commercial-proposals.builder.lines.quantity', {
                                        label: name
                                    })}
                                    onCommit={(quantity) => {
                                        if (quantity !== null)
                                            onQuantityChange(current.addonVersionId, quantity);
                                    }}
                                />
                            </div>
                            <Button
                                type="button"
                                variant="ghost"
                                aria-label={t(
                                    'admin-commercial-proposals.builder.lines.removeComplement',
                                    { label: name }
                                )}
                                onClick={() => onRemove(current.addonVersionId)}
                            >
                                <DeleteIcon aria-hidden="true" />
                            </Button>
                        </div>
                    </fieldset>
                );
            })}
        </section>
    );
}
