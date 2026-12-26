import { AlertTriangleIcon } from '@repo/icons';
import type { CommercialProposalOptions, VerticalEnum } from '@repo/schemas';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    addComplement,
    addLine,
    changeBasePlan,
    getAvailableVerticals,
    getProposalFormWarnings,
    type ProposalForm,
    removeLine,
    restoreLine,
    setComplementQuantity,
    setLimit,
    setQuota,
    toggleEntitlement
} from '@/features/billing-proposals/lib/proposal-form';
import { useTranslations } from '@/hooks/use-translations';
import { ProposalLineCard } from './ProposalLineCard';

/** Props for the full controlled vertical-lines section. */
export interface ProposalLinesSectionProps {
    readonly form: ProposalForm;
    readonly options: CommercialProposalOptions;
    readonly errorPath?: string;
    readonly onChange: (form: ProposalForm) => void;
}

/** Vertical cards and add-vertical control for the proposal builder. */
export function ProposalLinesSection({
    form,
    options,
    errorPath,
    onChange
}: ProposalLinesSectionProps) {
    const { t } = useTranslations();
    const available = getAvailableVerticals({ form, options });
    const touristWarning = getProposalFormWarnings({ form, options }).includes(
        'TOURIST_VIP_OVERLAP'
    );
    return (
        <section className="space-y-4">
            <Card>
                <CardHeader>
                    <CardTitle>{t('admin-commercial-proposals.builder.lines.title')}</CardTitle>
                </CardHeader>
                <CardContent>
                    <select
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                        aria-label={t('admin-commercial-proposals.builder.lines.addVertical')}
                        value=""
                        onChange={(event) =>
                            event.target.value &&
                            onChange(
                                addLine({
                                    form,
                                    vertical: event.target.value as VerticalEnum,
                                    options
                                })
                            )
                        }
                    >
                        <option value="">
                            {t('admin-commercial-proposals.builder.lines.chooseVertical')}
                        </option>
                        {available.map(({ vertical }) => (
                            <option
                                key={vertical}
                                value={vertical}
                            >
                                {vertical}
                            </option>
                        ))}
                    </select>
                </CardContent>
            </Card>
            {touristWarning ? (
                <p
                    role="status"
                    className="flex gap-2 text-amber-700 text-sm dark:text-amber-300"
                >
                    <AlertTriangleIcon aria-hidden="true" />
                    {t('admin-commercial-proposals.builder.lines.touristVipWarning')}
                </p>
            ) : null}
            {form.lines.map((line, lineIndex) => {
                const option = options.verticals.find(({ vertical }) => vertical === line.vertical);
                if (!option) return null;
                return (
                    <ProposalLineCard
                        key={line.vertical}
                        line={line}
                        option={option}
                        lineIndex={lineIndex}
                        errorPath={errorPath}
                        onPlanChange={(planVersionId) =>
                            onChange(
                                changeBasePlan({ form, index: lineIndex, planVersionId, options })
                            )
                        }
                        onRemove={() => onChange(removeLine({ form, index: lineIndex }))}
                        onRestore={() => onChange(restoreLine({ form, index: lineIndex }))}
                        onToggleEntitlement={(key, enabled) =>
                            onChange(
                                toggleEntitlement({ form, index: lineIndex, key, enabled, options })
                            )
                        }
                        onQuotaChange={(key, quota) =>
                            onChange(setQuota({ form, index: lineIndex, key, quota, options }))
                        }
                        onLimitChange={(key, value) =>
                            onChange(setLimit({ form, index: lineIndex, key, value, options }))
                        }
                        onAddComplement={(addonVersionId) =>
                            onChange(
                                addComplement({ form, index: lineIndex, addonVersionId, options })
                            )
                        }
                        onComplementQuantityChange={(addonVersionId, quantity) =>
                            onChange(
                                setComplementQuantity({
                                    form,
                                    index: lineIndex,
                                    addonVersionId,
                                    quantity,
                                    options
                                })
                            )
                        }
                    />
                );
            })}
        </section>
    );
}
