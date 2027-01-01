import {
    type AdminAgreementEligibilityResponse,
    AdminAgreementEligibilityResponseSchema,
    AGREEMENT_DEFAULTS,
    AgreementCreateRequestSchema,
    PermissionEnum
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { searchUsers } from '@/components/entity-form/fields/entity-selects/utils/user-api.utils';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { useAuthContext } from '@/hooks/use-auth-context';
import { usePlatformSetting } from '@/hooks/use-platform-setting';
import { useTranslations } from '@/hooks/use-translations';
import { fetchApi } from '@/lib/api/client';
import { useAgreementCustomerLookup } from '../../hooks/useAgreementCustomerLookup';
import {
    type AgreementWizardDraft,
    createAgreementWizardDraft
} from '../../lib/agreement-wizard-draft';
import { ChargingStep } from './ChargingStep';
import { CustomerStep } from './CustomerStep';
import { FreeItemsField } from './FreeItemsField';

// Verticals (A6.14/15) belong before items; review/offer (A6.18) follows charging.
const STEPS = ['customerStep', 'itemsStep', 'chargingStep'] as const;

/** Permission boundary keeps all customer reads inside the authorized subtree. */
export function AgreementWizardScreen() {
    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_MANAGE_AGREEMENTS]}>
            <Wizard />
        </PermissionGate>
    );
}

function Wizard() {
    const { t } = useTranslations();
    const { user } = useAuthContext();
    const [draft, setDraft] = useState(createAgreementWizardDraft);
    const [dirty, setDirty] = useState(false);
    const [step, setStep] = useState(0);
    const [eligibility, setEligibility] = useState<AdminAgreementEligibilityResponse | null>(null);
    const lookup = useAgreementCustomerLookup();
    const defaults = usePlatformSetting({ key: 'billing.agreementDefaults' });
    const instructions = usePlatformSetting({ key: 'billing.manualPaymentInstructions' });
    const change = (patch: Partial<AgreementWizardDraft>) => {
        setDirty(true);
        setDraft((previous) => ({ ...previous, ...patch }));
    };
    const itemsForm = useForm({
        defaultValues: { items: draft.items },
        onSubmit: ({ value }) => {
            const parsed = AgreementCreateRequestSchema.shape.items.safeParse(value.items);
            if (parsed.success) {
                change({ items: parsed.data });
                setStep(2);
            }
        }
    });
    return (
        <div className="space-y-6">
            <UnsavedChangesGuard
                isDirty={() => dirty}
                isSaving={() => false}
            />
            <ol className="flex flex-wrap gap-4">
                {STEPS.map((name, index) => (
                    <li
                        key={name}
                        aria-current={index === step ? 'step' : undefined}
                    >
                        {t(`admin-billing.agreements.wizard.${name}`)}
                    </li>
                ))}
            </ol>
            {step > 0 && (
                <Button
                    variant="outline"
                    onClick={() => setStep(step - 1)}
                >
                    {t('admin-billing.agreements.wizard.back')}
                </Button>
            )}
            <div hidden={step !== 0}>
                <CustomerStep
                    draft={draft}
                    actorId={user?.id ?? ''}
                    lookup={(input) => lookup.mutateAsync(input)}
                    searchUsers={searchUsers}
                    readEligibility={async (userId) =>
                        (
                            await fetchApi({
                                path: `/api/v1/admin/billing/agreements/customers/${userId}/eligibility`,
                                schema: AdminAgreementEligibilityResponseSchema
                            })
                        ).data
                    }
                    onChange={(patch, current) => {
                        change(patch);
                        if (current !== undefined) setEligibility(current);
                    }}
                    onDirty={() => setDirty(true)}
                    onNext={() => setStep(1)}
                />
            </div>
            {step === 1 && (
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        void itemsForm.handleSubmit();
                    }}
                    className="space-y-4"
                >
                    <itemsForm.Field name="items">
                        {(field) => (
                            <FreeItemsField
                                items={field.state.value}
                                onChange={(items) => {
                                    field.handleChange(items);
                                    change({ items });
                                }}
                            />
                        )}
                    </itemsForm.Field>
                    <itemsForm.Subscribe selector={(state) => state.values.items}>
                        {(items) => (
                            <Button
                                type="submit"
                                disabled={
                                    !AgreementCreateRequestSchema.shape.items.safeParse(items)
                                        .success
                                }
                            >
                                {t('admin-billing.agreements.wizard.next')}
                            </Button>
                        )}
                    </itemsForm.Subscribe>
                </form>
            )}
            <div hidden={step !== 2}>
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
                        draft={draft}
                        defaults={defaults.data.row?.value ?? AGREEMENT_DEFAULTS}
                        instructions={instructions.data.row?.value.text ?? ''}
                        previousNotEnded={Boolean(eligibility?.currentAgreement)}
                        onChange={change}
                    />
                )}
            </div>
        </div>
    );
}
