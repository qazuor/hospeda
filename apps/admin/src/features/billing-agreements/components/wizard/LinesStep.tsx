import {
    type AdminAgreementEligibilityResponse,
    type AgreementLineInput,
    AgreementLineInputSchema,
    VerticalEnum,
    VerticalEnumSchema
} from '@repo/schemas';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { AgreementBlockingList } from '../AgreementBlockingList';
import { AgreementOfferWarnings } from '../AgreementOfferWarnings';
import { AgreementLineRow } from './AgreementLineRow';

/** What another flow proposes under one line, and how it chooses that line's plan. */
export type RenderLineExtra = (input: {
    readonly line: AgreementLineInput;
    readonly blocked: boolean;
    readonly select: (planVersionId: string) => void;
}) => ReactNode;

/** Suggest Partner once; the server, not the browser, classifies existing titles. */
export function LinesStep({
    lines,
    eligibility,
    userId,
    prefilled = false,
    replacing = false,
    active,
    renderLineExtra,
    onChange,
    onNext
}: {
    readonly lines: AgreementLineInput[];
    readonly eligibility: AdminAgreementEligibilityResponse | null;
    readonly userId?: string;
    readonly prefilled?: boolean;
    readonly replacing?: boolean;
    readonly active: boolean;
    readonly renderLineExtra?: RenderLineExtra;
    readonly onChange: (lines: AgreementLineInput[]) => void;
    readonly onNext: () => void;
}) {
    const { t } = useTranslations();
    const initialized = useRef(false);
    const [suggested, setSuggested] = useState(false);
    // Rows can clear themselves in the same commit: each one builds on the previous result.
    const latest = useRef(lines);
    latest.current = lines;
    useEffect(() => {
        if (!active || initialized.current) return;
        initialized.current = true;
        if (
            prefilled ||
            replacing ||
            lines.length > 0 ||
            eligibility?.blocking.some((row) => row.vertical === VerticalEnum.PARTNER) ||
            eligibility?.warnings.some(({ row }) => row.vertical === VerticalEnum.PARTNER)
        )
            return;
        setSuggested(true);
        onChange([{ vertical: VerticalEnum.PARTNER, planVersionId: '' }]);
    }, [active, eligibility, lines, onChange, prefilled, replacing]);
    const replaceLine = (next: AgreementLineInput) => {
        latest.current = latest.current.map((row) => (row.vertical === next.vertical ? next : row));
        onChange(latest.current);
    };
    return (
        <div className="space-y-4">
            {lines.map((line) => (
                <AgreementLineRow
                    key={line.vertical}
                    line={line}
                    extra={renderLineExtra?.({
                        line,
                        blocked: Boolean(
                            eligibility?.blocking.some((row) => row.vertical === line.vertical)
                        ),
                        select: (planVersionId) => replaceLine({ ...line, planVersionId })
                    })}
                    prefilled={prefilled}
                    suggested={line.vertical === VerticalEnum.PARTNER && suggested}
                    noPartnerProfile={!eligibility?.hasPartnerProfile}
                    onChange={replaceLine}
                    onRemove={() => {
                        if (line.vertical === VerticalEnum.PARTNER) setSuggested(false);
                        onChange(lines.filter((row) => row.vertical !== line.vertical));
                    }}
                />
            ))}
            {VerticalEnumSchema.options
                .filter((vertical) => !lines.some((line) => line.vertical === vertical))
                .map((vertical) => (
                    <Button
                        key={vertical}
                        type="button"
                        variant="outline"
                        disabled={eligibility?.blocking.some((row) => row.vertical === vertical)}
                        onClick={() => onChange([...lines, { vertical, planVersionId: '' }])}
                    >
                        {t('admin-billing.agreements.wizard.addLine', {
                            vertical: t(`admin-billing.subscriptionAdmin.verticals.${vertical}`)
                        })}
                    </Button>
                ))}
            <AgreementOfferWarnings
                warnings={eligibility?.warnings ?? []}
                userId={userId}
            />
            {!!eligibility?.blocking.length && (
                <section>
                    <p>{t('admin-billing.agreements.blocking.title')}</p>
                    <AgreementBlockingList
                        rows={eligibility.blocking}
                        userId={userId}
                    />
                </section>
            )}
            <Button
                type="button"
                disabled={
                    !lines.length ||
                    lines.some(
                        (line) =>
                            !AgreementLineInputSchema.safeParse(line).success ||
                            eligibility?.blocking.some((row) => row.vertical === line.vertical)
                    )
                }
                onClick={onNext}
            >
                {t('admin-billing.agreements.wizard.next')}
            </Button>
        </div>
    );
}
