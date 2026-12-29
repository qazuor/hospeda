import { PermissionEnum } from '@repo/schemas';
import { useRef } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { useTranslations } from '@/hooks/use-translations';
import { AgreementDefaultsCard } from './AgreementDefaultsCard';
import { ManualPaymentInstructionsCard } from './ManualPaymentInstructionsCard';

const clean = () => false;

/** The two agreement settings: the defaults and the "how to pay" text (HOS-3471). */
export function AgreementSettingsPage() {
    const { t } = useTranslations();
    return (
        <PermissionGate
            permissions={[PermissionEnum.BILLING_MANAGE_AGREEMENTS]}
            fallback={<p role="alert">{t('admin-billing.agreements.settings.errors.forbidden')}</p>}
        >
            <SettingsCards />
        </PermissionGate>
    );
}

/** One guard for both cards: two blockers would ask twice for the same navigation. */
function SettingsCards() {
    const defaultsDirty = useRef<() => boolean>(clean);
    const instructionsDirty = useRef<() => boolean>(clean);
    return (
        <div className="space-y-6">
            <UnsavedChangesGuard
                isDirty={() => defaultsDirty.current() || instructionsDirty.current()}
                // Saving never navigates, so there is nothing to let through.
                isSaving={clean}
            />
            <AgreementDefaultsCard
                onDirtyReport={(isDirty) => {
                    defaultsDirty.current = isDirty;
                }}
            />
            <ManualPaymentInstructionsCard
                onDirtyReport={(isDirty) => {
                    instructionsDirty.current = isDirty;
                }}
            />
        </div>
    );
}
