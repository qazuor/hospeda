import { type AdminAgreementDetailResponse, PermissionEnum } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useAgreementOfferReplacement } from '../../hooks/useAgreementOfferReplacement';
import { useAgreement } from '../../hooks/useAgreements';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { agreementOfferGone } from '../../lib/agreement-offer-state';
import { agreementReplacementDraft } from '../../lib/agreement-wizard-prefill';
import { AgreementWizardScreen } from './AgreementWizardScreen';
import { OfferGoneNotice } from './ReplaceOfferNotices';

/** Resolves an ID-only handoff inside the normal agreement permission boundary. */
export function AgreementReplacementScreen({ agreementId }: { readonly agreementId: string }) {
    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_MANAGE_AGREEMENTS]}>
            <Replacement agreementId={agreementId} />
        </PermissionGate>
    );
}

function Replacement({ agreementId }: { readonly agreementId: string }) {
    const query = useAgreement({ agreementId });
    const { t } = useTranslations();
    if (query.data)
        return (
            <AgreementWizardScreen
                key={agreementId}
                initialDraft={agreementReplacementDraft({ detail: query.data })}
                initialCustomerName={query.data.customer.displayName ?? query.data.customer.email}
            />
        );
    if (query.isError)
        return (
            <div role="alert">
                <p>{agreementErrorMessage({ error: query.error, t })}</p>
                <Button onClick={() => void query.refetch()}>
                    {t('admin-billing.agreements.settings.retry')}
                </Button>
            </div>
        );
    return <p role="status">{t('admin-billing.agreements.detail.loading')}</p>;
}

/** Replaces the pending offer of an agreement, over terms read now (HOS-3481). */
export function AgreementOfferReplaceScreen({ agreementId }: { readonly agreementId: string }) {
    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_MANAGE_AGREEMENTS]}>
            <OfferReplacement
                key={agreementId}
                agreementId={agreementId}
            />
        </PermissionGate>
    );
}

function OfferReplacement({ agreementId }: { readonly agreementId: string }) {
    const query = useAgreement({ agreementId });
    const { refetch } = query;
    const { t } = useTranslations();
    const [opened, setOpened] = useState<AdminAgreementDetailResponse>();
    useEffect(() => {
        void refetch();
    }, [refetch]);
    // Latched: a later reread must never unmount what staff already edited.
    if (!opened && query.isFetchedAfterMount && !query.isFetching && !query.isError && query.data)
        setOpened(query.data);
    if (!opened)
        return query.isError && !query.isFetching ? (
            <div role="alert">
                <p>{agreementErrorMessage({ error: query.error, t })}</p>
                <Button onClick={() => void refetch()}>
                    {t('admin-billing.agreements.settings.retry')}
                </Button>
            </div>
        ) : (
            <p role="status">{t('admin-billing.agreements.detail.loading')}</p>
        );
    return (
        <OfferReplacementWizard
            opened={opened}
            reread={async () => {
                const result = await refetch();
                return result.isError ? null : (result.data ?? null);
            }}
        />
    );
}

function OfferReplacementWizard({
    opened,
    reread
}: {
    readonly opened: AdminAgreementDetailResponse;
    readonly reread: () => Promise<AdminAgreementDetailResponse | null>;
}) {
    const versionId = opened.versions.find((version) => version.status === 'OFFERED')?.versionId;
    const replacement = useAgreementOfferReplacement({
        agreementId: opened.agreementId,
        versionId,
        reread
    });
    const [draft] = useState(() => agreementReplacementDraft({ detail: opened }));
    const gone = agreementOfferGone({ detail: opened, versionId });
    if (gone)
        return (
            <OfferGoneNotice
                agreementId={opened.agreementId}
                reason={gone}
            />
        );
    return (
        <AgreementWizardScreen
            initialDraft={draft}
            initialCustomerName={opened.customer.displayName ?? opened.customer.email}
            replacement={replacement}
        />
    );
}
