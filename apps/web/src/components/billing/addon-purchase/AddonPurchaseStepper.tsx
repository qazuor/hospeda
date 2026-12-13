import { Button } from '@/components/account/ui/Button';
import { Stepper } from '@/components/account/ui/Stepper';
import { type AutoTargetLabel, stripVerticalFromPlanName } from '@/lib/billing/addon-auto-target';
import { resolveMySubscriptionVerticalLabelKey } from '@/lib/billing/my-subscription-summary';
import type { createTranslations, SupportedLocale } from '@/lib/i18n';
import styles from './AddonPurchase.module.css';
import { ADDON_PURCHASE_STEP_INDEX, type AddonPurchaseView } from './use-addon-purchase-back';

type Translate = ReturnType<typeof createTranslations>['t'];

/**
 * The text step 2 shows when the destination was chosen for the owner (D-4): the account, the
 * subscription (vertical and plan from the read) or the listing (name and vertical).
 *
 * @param input.autoTarget - What was resolved.
 * @param input.t - Translator.
 */
export function autoTargetText(input: {
    readonly autoTarget: AutoTargetLabel;
    readonly t: Translate;
}): string {
    const { autoTarget, t } = input;
    if (autoTarget.kind === 'account') return t('billing.addonPurchase.autoSelected.account');
    const vertical = t(resolveMySubscriptionVerticalLabelKey({ vertical: autoTarget.vertical }));
    return autoTarget.kind === 'subscription'
        ? t('billing.addonPurchase.autoSelected.subscription', undefined, {
              vertical,
              plan: stripVerticalFromPlanName({
                  planName: autoTarget.planName,
                  verticalLabel: vertical
              })
          })
        : t('billing.addonPurchase.autoSelected.listing', undefined, {
              name: autoTarget.name,
              vertical
          });
}

/**
 * HOS-2485: the purchase position (display only; Back moves between views). Always the three
 * steps; when step 2 was resolved on its own (HOS-2988) it is marked done and says what it
 * resolved to. Renders nothing in views outside the three choosing steps.
 */
export function AddonPurchaseStepper(input: {
    readonly view: AddonPurchaseView;
    readonly autoTarget: AutoTargetLabel | null;
    readonly canGoBack: boolean;
    readonly busy: boolean;
    readonly onBack: () => void;
    readonly locale: SupportedLocale;
    readonly t: Translate;
}) {
    const { t, autoTarget } = input;
    const stepIndex = ADDON_PURCHASE_STEP_INDEX[input.view];
    if (stepIndex === undefined) return null;
    const steps = (['offer', 'target', 'confirm'] as const).map((id) => ({
        id,
        label:
            id === 'target' && autoTarget && input.view === 'SUMMARY' ? (
                <span data-testid="addon-step-target-auto">
                    {t('billing.addonPurchase.steps.target')}
                    <span className={styles.stepDetail}>{autoTargetText({ autoTarget, t })}</span>
                </span>
            ) : (
                t(`billing.addonPurchase.steps.${id}`)
            )
    }));
    return (
        <Stepper
            steps={steps}
            current={stepIndex}
            label={t('billing.addonPurchase.steps.label')}
            locale={input.locale}
            action={
                input.canGoBack ? (
                    <Button
                        variant="ghost"
                        size="sm"
                        data-testid="addon-purchase-back"
                        disabled={input.busy}
                        onClick={input.onBack}
                    >
                        {t('billing.addonPurchase.back')}
                    </Button>
                ) : undefined
            }
        />
    );
}
