import { EditIcon, RotateCcwIcon } from '@repo/icons';
import type { CommercialProposalOptions } from '@repo/schemas';
import { useState } from 'react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { isProposalLineAdjusted } from '@/features/billing-proposals/lib/proposal-form';
import type { ProposalFormLine } from '@/features/billing-proposals/lib/proposal-form-line';
import type {
    ProposalNumericDraft,
    ProposalNumericField
} from '@/features/billing-proposals/lib/proposal-form-numbers';
import { PROPOSAL_VERTICAL_KEYS } from '@/features/billing-proposals/lib/proposal-vertical-labels';
import { useTranslations } from '@/hooks/use-translations';
import { ProposalLineComplements } from './ProposalLineComplements';
import { ProposalLineEntitlements } from './ProposalLineEntitlements';
import { ProposalLineLimits } from './ProposalLineLimits';
import { ProposalSelect } from './ProposalSelect';

type VerticalOption = CommercialProposalOptions['verticals'][number];

/** Controlled callbacks for one proposal line card. */
export interface ProposalLineCardProps {
    readonly numericDrafts?: readonly ProposalNumericDraft[];
    readonly onNumericDraft: (field: ProposalNumericField, text: string) => void;
    readonly line: ProposalFormLine;
    readonly option: VerticalOption;
    readonly lineIndex: number;
    readonly errorPath?: string;
    readonly onPlanChange: (planVersionId: string) => void;
    readonly onRemove: () => void;
    readonly onRestore: () => void;
    readonly onToggleEntitlement: (key: string, enabled: boolean) => void;
    readonly onQuotaChange: (key: string, quota: number | null) => void;
    readonly onLimitChange: (key: string, value: number) => void;
    readonly onAddComplement: (addonVersionId: string) => void;
    readonly onRemoveComplement: (addonVersionId: string) => void;
    readonly onComplementQuantityChange: (addonVersionId: string, quantity: number) => void;
}

/** One vertical card with plan values, adjustments and complements. */
export function ProposalLineCard(props: ProposalLineCardProps) {
    const { t } = useTranslations();
    const [pendingPlan, setPendingPlan] = useState<string | null>(null);
    const adjusted = isProposalLineAdjusted({ line: props.line });
    const unavailablePlan =
        props.line.planVersionId &&
        !props.option.plans.some((plan) => plan.planVersionId === props.line.planVersionId);
    const choosePlan = (planVersionId: string) => {
        if (planVersionId === props.line.planVersionId) return;
        if (props.line.planVersionId && (adjusted || props.line.complements.length > 0))
            setPendingPlan(planVersionId);
        else props.onPlanChange(planVersionId);
    };
    return (
        <Card data-line-index={props.lineIndex}>
            <CardHeader>
                <div className="flex items-start justify-between gap-3">
                    <div>
                        <CardTitle className="flex items-center gap-2 text-lg">
                            {t(PROPOSAL_VERTICAL_KEYS[props.line.vertical])}
                            {props.line.suggested ? (
                                <span className="rounded-full bg-primary/10 px-2 py-1 text-primary text-xs">
                                    {t('admin-commercial-proposals.builder.lines.suggested')}
                                </span>
                            ) : null}
                            {adjusted ? (
                                <span className="font-medium text-primary text-xs">
                                    <EditIcon aria-hidden="true" />
                                    {t('admin-commercial-proposals.builder.lines.changed')}
                                </span>
                            ) : null}
                        </CardTitle>
                        <CardDescription>
                            {props.line.suggested
                                ? t('admin-commercial-proposals.builder.lines.suggestedHelp')
                                : t('admin-commercial-proposals.builder.lines.planHiddenHelp')}
                        </CardDescription>
                    </div>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={props.onRemove}
                    >
                        {t('admin-commercial-proposals.builder.lines.remove')}
                    </Button>
                </div>
            </CardHeader>
            <CardContent className="space-y-5">
                <div
                    className="space-y-2"
                    data-error-path={`lines.${props.lineIndex}.planVersionId`}
                >
                    <Label htmlFor={`proposal-${props.line.vertical}-plan`}>
                        {t('admin-commercial-proposals.builder.lines.plan')}
                    </Label>
                    <ProposalSelect
                        id={`proposal-${props.line.vertical}-plan`}
                        label={t('admin-commercial-proposals.builder.lines.plan')}
                        placeholder={t('admin-commercial-proposals.builder.lines.choosePlan')}
                        value={props.line.planVersionId ?? ''}
                        invalid={props.errorPath === `lines.${props.lineIndex}.planVersionId`}
                        onChange={choosePlan}
                        options={[
                            ...(unavailablePlan && props.line.planVersionId
                                ? [
                                      {
                                          value: props.line.planVersionId,
                                          label: t(
                                              'admin-commercial-proposals.builder.lines.unavailablePlan'
                                          ),
                                          disabled: true
                                      }
                                  ]
                                : []),
                            ...props.option.plans.map((plan) => ({
                                value: plan.planVersionId,
                                label: plan.name
                            }))
                        ]}
                    />
                </div>
                {props.line.planVersionId ? (
                    <>
                        {adjusted && !props.line.baseUnavailable ? (
                            <Button
                                type="button"
                                variant="outline"
                                onClick={props.onRestore}
                            >
                                <RotateCcwIcon aria-hidden="true" />
                                {t('admin-commercial-proposals.builder.lines.restore')}
                            </Button>
                        ) : null}
                        <ProposalLineEntitlements
                            numericDrafts={props.numericDrafts}
                            onNumericDraft={props.onNumericDraft}
                            line={props.line}
                            option={props.option}
                            lineIndex={props.lineIndex}
                            errorPath={props.errorPath}
                            onToggle={props.onToggleEntitlement}
                            onQuotaChange={props.onQuotaChange}
                        />
                        <ProposalLineLimits
                            numericDrafts={props.numericDrafts}
                            onNumericDraft={props.onNumericDraft}
                            line={props.line}
                            option={props.option}
                            lineIndex={props.lineIndex}
                            errorPath={props.errorPath}
                            onChange={props.onLimitChange}
                        />
                        <ProposalLineComplements
                            numericDrafts={props.numericDrafts}
                            onNumericDraft={props.onNumericDraft}
                            line={props.line}
                            option={props.option}
                            lineIndex={props.lineIndex}
                            errorPath={props.errorPath}
                            onAdd={props.onAddComplement}
                            onRemove={props.onRemoveComplement}
                            onQuantityChange={props.onComplementQuantityChange}
                        />
                    </>
                ) : null}
            </CardContent>
            <AlertDialog
                open={pendingPlan !== null}
                onOpenChange={(open) => !open && setPendingPlan(null)}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('admin-commercial-proposals.builder.lines.changePlanTitle')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('admin-commercial-proposals.builder.lines.changePlanDescription')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>
                            {t('admin-commercial-proposals.common.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                if (pendingPlan) props.onPlanChange(pendingPlan);
                                setPendingPlan(null);
                            }}
                        >
                            {t('admin-commercial-proposals.builder.lines.changePlanConfirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Card>
    );
}
