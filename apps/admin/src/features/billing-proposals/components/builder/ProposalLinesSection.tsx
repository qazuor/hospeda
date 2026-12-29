import { AlertTriangleIcon } from '@repo/icons';
import type {
    CommercialProposalOptions,
    CommercialProposalVersion,
    CommercialProposalWarning
} from '@repo/schemas';
import { useEffect, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    addComplement,
    addLine,
    changeBasePlan,
    getAvailableVerticals,
    getProposalFormWarnings,
    type ProposalForm,
    removeComplement,
    removeLine,
    restoreLine,
    setComplementQuantity,
    setLimit,
    setQuota,
    toggleEntitlement
} from '@/features/billing-proposals/lib/proposal-form';
import { PROPOSAL_VERTICAL_KEYS } from '@/features/billing-proposals/lib/proposal-vertical-labels';
import { useTranslations } from '@/hooks/use-translations';
import { getComplementRefresh, refreshLineFromCatalog } from '../../lib/proposal-form-refresh';
import { ProposalCatalogWarnings } from './ProposalCatalogWarnings';
import { ProposalLineCard } from './ProposalLineCard';
import { ProposalSelect } from './ProposalSelect';

/** Props for the full controlled vertical-lines section. */
export interface ProposalLinesSectionProps {
    readonly form: ProposalForm;
    readonly options: CommercialProposalOptions;
    readonly errorPath?: string;
    readonly storedLines?: CommercialProposalVersion['content']['lines'];
    readonly warnings?: readonly CommercialProposalWarning[];
    readonly onChange: (form: ProposalForm) => void;
}

/** Vertical cards and add-vertical control for the proposal builder. */
export function ProposalLinesSection({
    form,
    options,
    errorPath,
    storedLines,
    warnings = [],
    onChange
}: ProposalLinesSectionProps) {
    const { t } = useTranslations();
    const root = useRef<HTMLElement>(null);
    useEffect(() => {
        if (!errorPath) return;
        const targets = root.current?.querySelectorAll<HTMLElement>('[data-error-path]');
        const target = Array.from(targets ?? []).find(
            (node) => node.dataset.errorPath === errorPath
        );
        const container = target?.closest<HTMLElement>('[data-focus-container]');
        (
            container ??
            target?.querySelector<HTMLElement>(
                'input:not(:disabled), button:not(:disabled), [role="switch"]'
            ) ??
            target
        )?.focus();
    }, [errorPath]);
    const available = getAvailableVerticals({ form, options });
    const touristWarning = getProposalFormWarnings({ form, options }).includes(
        'TOURIST_VIP_OVERLAP'
    );
    return (
        <section
            ref={root}
            className="space-y-4"
        >
            <Card>
                <CardHeader>
                    <CardTitle>{t('admin-commercial-proposals.builder.lines.title')}</CardTitle>
                </CardHeader>
                <CardContent>
                    <ProposalSelect
                        label={t('admin-commercial-proposals.builder.lines.addVertical')}
                        placeholder={t('admin-commercial-proposals.builder.lines.chooseVertical')}
                        value=""
                        onChange={(value) => {
                            const selected = available.find((entry) => entry.vertical === value);
                            if (selected)
                                onChange(addLine({ form, vertical: selected.vertical, options }));
                        }}
                        options={available.map(({ vertical }) => ({
                            value: vertical,
                            label: t(PROPOSAL_VERTICAL_KEYS[vertical])
                        }))}
                    />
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
                const storedIndex =
                    storedLines?.findIndex((entry) => entry.vertical === line.vertical) ?? -1;
                const stored = storedLines?.[storedIndex];
                const lineWarnings =
                    stored?.planVersionId === line.planVersionId
                        ? warnings.filter(
                              ({ path }) =>
                                  path === `lines.${storedIndex}` ||
                                  path.startsWith(`lines.${storedIndex}.`)
                          )
                        : [];
                return (
                    <ProposalLineCard
                        key={line.vertical}
                        line={line}
                        option={option}
                        lineIndex={lineIndex}
                        errorPath={errorPath}
                        catalogWarnings={
                            <ProposalCatalogWarnings
                                warnings={lineWarnings}
                                baseUnavailable={line.baseUnavailable}
                                complementChanges={
                                    getComplementRefresh({
                                        line,
                                        storedComplements: stored?.complements ?? [],
                                        options
                                    }).changes
                                }
                                onChoosePlan={() =>
                                    document
                                        .getElementById(`proposal-${line.vertical}-plan`)
                                        ?.focus()
                                }
                                onRefresh={() => {
                                    if (!stored) return;
                                    const next = refreshLineFromCatalog({
                                        line,
                                        options,
                                        storedBase: {
                                            planId: stored.planId,
                                            entitlements: line.baseEntitlements,
                                            limits: line.baseLimits,
                                            complements: stored.complements,
                                            unavailable: line.baseUnavailable
                                        }
                                    });
                                    onChange({
                                        ...form,
                                        lines: form.lines.map((entry, index) =>
                                            index === lineIndex ? next : entry
                                        )
                                    });
                                }}
                            />
                        }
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
                        onRemoveComplement={(addonVersionId) =>
                            onChange(removeComplement({ form, index: lineIndex, addonVersionId }))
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
