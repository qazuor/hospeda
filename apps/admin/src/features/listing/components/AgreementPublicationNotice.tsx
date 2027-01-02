import { useAgreementEligibility } from '@/features/billing-agreements/hooks/useAgreements';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';

const REASON_KEYS = {
    AGREEMENT_RESPONSE_REQUIRED: 'admin-billing.agreements.publicationNotice.required',
    AGREEMENT_RESPONSE_CLOSING: 'admin-billing.agreements.publicationNotice.closing'
} as const;

/** The read refuses these on purpose (own account, unavailable customer): nothing to report. */
const SILENT_STATUSES: ReadonlySet<number> = new Set([403, 422]);

/**
 * Tells the team why a customer cannot publish something not already covered (AC-19.4). It only
 * informs: answering the proposal and publishing stay with the customer. The reason is the
 * server's; nothing here infers it. Mount it only for a holder of `BILLING_MANAGE_AGREEMENTS`.
 *
 * @param input.userId - The customer whose file is open.
 */
export function AgreementPublicationNotice({ userId }: { readonly userId: string }) {
    const { t } = useTranslations();
    const query = useAgreementEligibility({ userId });
    if (query.isError) {
        if (isApiError(query.error) && SILENT_STATUSES.has(query.error.status)) return null;
        return (
            <p
                role="alert"
                className="rounded-md border p-4 text-muted-foreground text-sm"
            >
                {t('admin-billing.agreements.publicationNotice.unavailable')}
            </p>
        );
    }
    const reason = query.data?.publicationBlock;
    if (!reason) return null;
    return (
        <p
            role="status"
            className="rounded-md border border-amber-500 bg-amber-50 p-4 text-sm dark:bg-amber-950"
        >
            {t(REASON_KEYS[reason])}
        </p>
    );
}
