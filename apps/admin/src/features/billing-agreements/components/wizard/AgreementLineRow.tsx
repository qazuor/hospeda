import { type AgreementLineInput, type PrivatePlanListResponse, VerticalEnum } from '@repo/schemas';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { usePrivatePlans } from '../../hooks/usePrivatePlans';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { PrivatePlanDialog } from '../private-plan/PrivatePlanDialog';

/** One line, without an implicit commercial plan choice. */
export function AgreementLineRow({
    line,
    suggested,
    noPartnerProfile,
    prefilled = false,
    extra,
    onChange,
    onRemove
}: {
    readonly line: AgreementLineInput;
    readonly suggested: boolean;
    readonly noPartnerProfile: boolean;
    readonly prefilled?: boolean;
    /** What the flow that opened the wizard proposes for this line. */
    readonly extra?: ReactNode;
    readonly onChange: (line: AgreementLineInput) => void;
    readonly onRemove: () => void;
}) {
    const { t } = useTranslations();
    const plans = usePrivatePlans({ vertical: line.vertical });
    const [editor, setEditor] = useState<{
        plan?: PrivatePlanListResponse['plans'][number];
    } | null>(null);
    const [unavailable, setUnavailable] = useState(false);
    const initialVersion = useRef(prefilled ? line.planVersionId : '');
    const selected = plans.data?.plans.find(
        (plan) => plan.currentVersion.planVersionId === line.planVersionId
    );
    useEffect(() => {
        if (!plans.isSuccess || !plans.isFetchedAfterMount || plans.isFetching) return;
        if (!initialVersion.current) return;
        const previousVersion = initialVersion.current;
        initialVersion.current = '';
        if (line.planVersionId !== previousVersion || selected) return;
        setUnavailable(true);
        onChange({ ...line, planVersionId: '' });
    }, [plans.isSuccess, plans.isFetchedAfterMount, plans.isFetching, line, selected, onChange]);
    return (
        <section className="space-y-3 rounded border p-4">
            <h3>{t(`admin-billing.subscriptionAdmin.verticals.${line.vertical}`)}</h3>
            {suggested && <p>{t('admin-billing.agreements.wizard.partner.suggested')}</p>}
            {line.vertical === VerticalEnum.PARTNER && noPartnerProfile && (
                <p>{t('admin-billing.agreements.wizard.partner.noProfile')}</p>
            )}
            {plans.isPending && <p role="status">{t('admin-billing.agreements.wizard.loading')}</p>}
            {unavailable && !line.planVersionId && (
                <p role="status">
                    {t('admin-billing.agreements.reasons.AGREEMENT_LINE_NOT_CURRENT')}
                </p>
            )}
            {plans.error && (
                <div role="alert">
                    <p>{agreementErrorMessage({ error: plans.error, t })}</p>
                    <Button onClick={() => void plans.refetch()}>
                        {t('admin-billing.agreements.settings.retry')}
                    </Button>
                </div>
            )}
            {extra}
            <label>
                {t('admin-billing.agreements.privatePlan.choose')}
                <select
                    value={line.planVersionId}
                    onChange={(event) => onChange({ ...line, planVersionId: event.target.value })}
                >
                    <option value="">{t('admin-billing.agreements.privatePlan.choose')}</option>
                    {line.planVersionId && !selected && (
                        <option value={line.planVersionId}>
                            {t('admin-billing.agreements.privatePlan.saved')}
                        </option>
                    )}
                    {plans.data?.plans.map((plan) => (
                        <option
                            key={plan.planId}
                            value={plan.currentVersion.planVersionId}
                        >
                            {plan.name}
                        </option>
                    ))}
                </select>
            </label>
            <Button
                type="button"
                variant="outline"
                onClick={() => setEditor({})}
            >
                {t('admin-billing.agreements.privatePlan.create')}
            </Button>
            {selected && (
                <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditor({ plan: selected })}
                >
                    {t('admin-billing.agreements.privatePlan.publish')}
                </Button>
            )}
            <Button
                type="button"
                variant="outline"
                onClick={onRemove}
            >
                {t('admin-billing.agreements.wizard.removeLine')}
            </Button>
            {editor && (
                <PrivatePlanDialog
                    vertical={line.vertical}
                    plan={editor.plan}
                    onClose={() => setEditor(null)}
                    onSaved={(result) => {
                        onChange({ ...line, planVersionId: result.planVersionId });
                        setEditor(null);
                    }}
                />
            )}
        </section>
    );
}
