import { AGREEMENT_DEFAULTS, type AgreementCreateRequest } from '@repo/schemas';
import { Button } from '@/components/ui/button';
import { usePlatformSetting } from '@/hooks/use-platform-setting';
import { useTranslations } from '@/hooks/use-translations';
import type { AgreementWizardDraft } from '../../lib/agreement-wizard-draft';
import { ChargingStep } from './ChargingStep';

/** The charging step over the two platform settings it depends on. */
export function ChargingPanel({
    draftKey,
    draft,
    previousNotEnded,
    onChange,
    onNext
}: {
    /** Remounts the form when the customer changes. */
    readonly draftKey: string;
    readonly draft: AgreementWizardDraft;
    readonly previousNotEnded: boolean;
    readonly onChange: (patch: Partial<AgreementWizardDraft>) => void;
    readonly onNext: (request: AgreementCreateRequest) => void;
}) {
    const { t } = useTranslations();
    const defaults = usePlatformSetting({ key: 'billing.agreementDefaults' });
    const instructions = usePlatformSetting({ key: 'billing.manualPaymentInstructions' });
    return (
        <>
            {(defaults.isPending || instructions.isPending) && (
                <p role="status">{t('admin-billing.agreements.wizard.loading')}</p>
            )}
            {(defaults.error || instructions.error) && (
                <div role="alert">
                    <p>{t('admin-billing.agreements.genericError')}</p>
                    <Button
                        onClick={() => {
                            void defaults.refetch();
                            void instructions.refetch();
                        }}
                    >
                        {t('admin-billing.agreements.settings.retry')}
                    </Button>
                </div>
            )}
            {defaults.data && instructions.data && (
                <ChargingStep
                    key={draftKey}
                    draft={draft}
                    defaults={defaults.data.row?.value ?? AGREEMENT_DEFAULTS}
                    instructions={instructions.data.row?.value.text ?? ''}
                    previousNotEnded={previousNotEnded}
                    onChange={onChange}
                    onNext={onNext}
                />
            )}
        </>
    );
}
