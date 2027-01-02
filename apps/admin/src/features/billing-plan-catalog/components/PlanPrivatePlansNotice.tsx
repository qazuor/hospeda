import type { TranslationKey } from '@repo/i18n';
import { isUnlimitedLimit, type PlanPublicationConfirmation } from '@repo/schemas';
import { Switch } from '@/components/ui/switch';
import { useTranslations } from '@/hooks/use-translations';

/** Whether the launch reaches the private plans, and why not when it does not. */
export interface PrivatePlansChoice {
    readonly include: boolean;
    readonly reason: string;
}

const ROOT = 'admin-billing.planCatalogEditor.privatePlans';

/**
 * What publishing means for the private plans based on the plan (HOS-2211, AC-17.3). With nobody
 * gaining and nothing removed there is nothing to say.
 */
export function PlanPrivatePlansNotice({
    confirmation,
    choice,
    onChange,
    reasonInvalid,
    disabled
}: {
    readonly confirmation: PlanPublicationConfirmation;
    readonly choice: PrivatePlansChoice;
    readonly onChange: (choice: PrivatePlansChoice) => void;
    readonly reasonInvalid: boolean;
    readonly disabled: boolean;
}) {
    const { t, tPlural } = useTranslations();
    const { affectedPlans, additions, agreementsToNotify } = confirmation.privatePlans;
    const keeps = confirmation.privatePlansKeepTheirValues === true;
    const reaches = affectedPlans.length > 0;
    if (!reaches && !keeps) return null;
    return (
        <section
            data-testid="plan-version-review-private-plans"
            className="space-y-3 rounded-md border p-3"
        >
            <h4 className="font-medium">{t(`${ROOT}.title`)}</h4>
            {reaches && (
                <>
                    <p>{t(`${ROOT}.affected`)}</p>
                    <ul className="list-disc pl-5">
                        {affectedPlans.map((plan) => (
                            <li key={plan.planId}>{plan.name}</li>
                        ))}
                    </ul>
                    <p>{t(`${ROOT}.additions`)}</p>
                    <ul className="list-disc pl-5">
                        {additions.map(({ kind, key, value }) => (
                            <li key={`${kind}-${key}`}>
                                {t(
                                    (kind === 'LIMIT'
                                        ? `billing.comparison.limitLabel.${key}`
                                        : `billing.entitlement.${key}`) as TranslationKey
                                )}
                                {value === null
                                    ? ''
                                    : `: ${
                                          isUnlimitedLimit({ value })
                                              ? t('admin-billing.agreements.privatePlan.unlimited')
                                              : value
                                      }`}
                            </li>
                        ))}
                    </ul>
                    <p>
                        {agreementsToNotify === 0
                            ? t(`${ROOT}.noAgreementsToNotify`)
                            : tPlural(`${ROOT}.agreementsToNotify`, agreementsToNotify)}
                    </p>
                    <label
                        className="flex items-center gap-2"
                        htmlFor="plan-private-plans-include"
                    >
                        <Switch
                            id="plan-private-plans-include"
                            checked={choice.include}
                            disabled={disabled}
                            onCheckedChange={(include) => onChange({ ...choice, include })}
                        />
                        {t(`${ROOT}.include`)}
                    </label>
                    {!choice.include && (
                        <label className="block space-y-1">
                            <span>{t(`${ROOT}.excludeReason`)}</span>
                            <textarea
                                className="w-full rounded-md border p-2"
                                value={choice.reason}
                                maxLength={300}
                                disabled={disabled}
                                aria-invalid={reasonInvalid}
                                onChange={(event) =>
                                    onChange({ ...choice, reason: event.target.value })
                                }
                            />
                            {reasonInvalid && (
                                <span
                                    role="alert"
                                    className="block text-destructive"
                                >
                                    {t(`${ROOT}.excludeReasonInvalid`)}
                                </span>
                            )}
                        </label>
                    )}
                </>
            )}
            {keeps && <p>{t(`${ROOT}.keepWhatTheyHave`)}</p>}
        </section>
    );
}
