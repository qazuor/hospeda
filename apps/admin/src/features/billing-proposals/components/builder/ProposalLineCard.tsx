import { RotateCcwIcon } from '@repo/icons';
import type { CommercialProposalOptions } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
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
import { useTranslations } from '@/hooks/use-translations';
import { ProposalLineComplements } from './ProposalLineComplements';
import { ProposalLineEntitlements } from './ProposalLineEntitlements';
import { ProposalLineLimits } from './ProposalLineLimits';

type VerticalOption = CommercialProposalOptions['verticals'][number];

/** Controlled callbacks for one proposal line card. */
export interface ProposalLineCardProps {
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
    readonly onComplementQuantityChange: (addonVersionId: string, quantity: number) => void;
}

/** One vertical card with plan values, adjustments and complements. */
export function ProposalLineCard(props: ProposalLineCardProps) {
    const { t } = useTranslations();
    const [pendingPlan, setPendingPlan] = useState<string | null>(null);
    const planRef = useRef<HTMLSelectElement>(null);
    const adjusted = isProposalLineAdjusted({ line: props.line });
    useEffect(() => {
        if (props.errorPath === `lines.${props.lineIndex}.planVersionId`) {
            planRef.current?.focus();
        }
    }, [props.errorPath, props.lineIndex]);
    const choosePlan = (planVersionId: string) => {
        if (props.line.planVersionId && adjusted) setPendingPlan(planVersionId);
        else props.onPlanChange(planVersionId);
    };
    return (
        <Card data-line-index={props.lineIndex}>
            <CardHeader>
                <div className="flex items-start justify-between gap-3">
                    <div>
                        <CardTitle className="flex items-center gap-2 text-lg">
                            {props.line.vertical}
                            {props.line.suggested ? (
                                <span className="rounded-full bg-primary/10 px-2 py-1 text-primary text-xs">
                                    {t('admin-commercial-proposals.builder.lines.suggested')}
                                </span>
                            ) : null}
                            {adjusted ? (
                                <span className="font-medium text-primary text-xs">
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
                <div className="space-y-2">
                    <Label htmlFor={`proposal-line-${props.lineIndex}-plan`}>
                        {t('admin-commercial-proposals.builder.lines.plan')}
                    </Label>
                    <select
                        ref={planRef}
                        id={`proposal-line-${props.lineIndex}-plan`}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                        value={props.line.planVersionId ?? ''}
                        aria-invalid={props.errorPath === `lines.${props.lineIndex}.planVersionId`}
                        onChange={(event) => event.target.value && choosePlan(event.target.value)}
                    >
                        <option value="">
                            {t('admin-commercial-proposals.builder.lines.choosePlan')}
                        </option>
                        {props.option.plans.map((plan) => (
                            <option
                                key={plan.planVersionId}
                                value={plan.planVersionId}
                            >
                                {plan.name}
                            </option>
                        ))}
                    </select>
                </div>
                {props.line.planVersionId ? (
                    <>
                        {adjusted ? (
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
                            line={props.line}
                            option={props.option}
                            lineIndex={props.lineIndex}
                            errorPath={props.errorPath}
                            onToggle={props.onToggleEntitlement}
                            onQuotaChange={props.onQuotaChange}
                        />
                        <ProposalLineLimits
                            line={props.line}
                            option={props.option}
                            lineIndex={props.lineIndex}
                            errorPath={props.errorPath}
                            onChange={props.onLimitChange}
                        />
                        <ProposalLineComplements
                            line={props.line}
                            option={props.option}
                            lineIndex={props.lineIndex}
                            errorPath={props.errorPath}
                            onAdd={props.onAddComplement}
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
