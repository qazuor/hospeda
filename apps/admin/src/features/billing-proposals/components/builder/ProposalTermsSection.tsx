import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
    getProposalNumericText,
    setProposalNumericDraft
} from '@/features/billing-proposals/lib/proposal-form-numbers';
import { useTranslations } from '@/hooks/use-translations';
import { ProposalNumberInput } from './ProposalNumberInput';
import type { ProposalFormSectionProps } from './ProposalRecipientSection';

/** Props for version validity and immutable conditions. */
export interface ProposalTermsSectionProps extends ProposalFormSectionProps {
    readonly currentConditionsText: string;
}

/** Validity and read-only conditions snapshot controls. */
export function ProposalTermsSection({
    form,
    currentConditionsText,
    onChange
}: ProposalTermsSectionProps) {
    const { t } = useTranslations();
    const canUseCurrent =
        form.conditions === 'keep' && form.conditionsText !== currentConditionsText;
    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-commercial-proposals.builder.terms.title')}</CardTitle>
                <CardDescription>
                    {t('admin-commercial-proposals.builder.terms.readOnlyHelp')}
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="space-y-2">
                    <Label htmlFor="proposal-validity">
                        {t('admin-commercial-proposals.builder.terms.validityDays')}
                    </Label>
                    <ProposalNumberInput
                        id="proposal-validity"
                        min={1}
                        max={365}
                        value={form.validityDays}
                        draft={getProposalNumericText({ form, field: { kind: 'validityDays' } })}
                        onDraftChange={(text) =>
                            onChange(
                                setProposalNumericDraft({
                                    form,
                                    field: { kind: 'validityDays' },
                                    text
                                })
                            )
                        }
                        onCommit={(value) => {
                            if (value !== null) onChange({ ...form, validityDays: value });
                        }}
                    />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="proposal-conditions">
                        {t('admin-commercial-proposals.builder.terms.conditions')}
                    </Label>
                    <Textarea
                        id="proposal-conditions"
                        readOnly
                        value={form.conditionsText}
                    />
                </div>
                {canUseCurrent ? (
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                            onChange({
                                ...form,
                                conditionsText: currentConditionsText,
                                conditions: 'current'
                            })
                        }
                    >
                        {t('admin-commercial-proposals.builder.terms.useCurrent')}
                    </Button>
                ) : null}
            </CardContent>
        </Card>
    );
}
