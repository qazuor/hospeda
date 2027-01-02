import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { AgreementReplaceNotice } from '../../hooks/useAgreementOfferReplacement';
import type { AgreementOfferGone } from '../../lib/agreement-offer-state';

/** Who the new terms are for, read-only, and the way back. */
export function ReplaceOfferHeader({
    agreementId,
    customerName,
    tradeName
}: {
    readonly agreementId: string;
    readonly customerName: string;
    readonly tradeName: string;
}) {
    const { t } = useTranslations();
    return (
        <header className="space-y-1">
            <p>{t('admin-billing.agreements.replace.customer', { name: customerName })}</p>
            <p>{t('admin-billing.agreements.replace.tradeName', { name: tradeName })}</p>
            <BackToAgreement agreementId={agreementId} />
        </header>
    );
}

/** The way back to the agreement being replaced. */
function BackToAgreement({ agreementId }: { readonly agreementId: string }) {
    const { t } = useTranslations();
    return (
        <Link
            to={ADMIN_ROUTES.agreements.detail}
            params={{ agreementId }}
            className="text-primary underline"
        >
            {t('admin-billing.agreements.replace.back')}
        </Link>
    );
}

/** The offer is no longer there to replace: say what happened and send staff back. */
export function OfferGoneNotice({
    agreementId,
    reason
}: {
    readonly agreementId: string;
    readonly reason: AgreementOfferGone;
}) {
    const { t } = useTranslations();
    return (
        <div
            role="alert"
            className="space-y-3"
        >
            <p>{t(`admin-billing.agreements.replace.gone.${reason}`)}</p>
            <BackToAgreement agreementId={agreementId} />
        </div>
    );
}

/** An answer that could not be confirmed; repeating is only offered after a successful read. */
export function ReplaceOutcomeNotice({
    notice,
    busy,
    onRecheck
}: {
    readonly notice: AgreementReplaceNotice;
    readonly busy: boolean;
    readonly onRecheck: () => void;
}) {
    const { t } = useTranslations();
    if (!notice) return null;
    return (
        <div
            role="alert"
            className="space-y-2"
        >
            <p>{t(`admin-billing.agreements.replace.${notice}`)}</p>
            {notice === 'unverified' && (
                <Button
                    disabled={busy}
                    onClick={onRecheck}
                >
                    {t('admin-billing.agreements.replace.recheck')}
                </Button>
            )}
        </div>
    );
}
