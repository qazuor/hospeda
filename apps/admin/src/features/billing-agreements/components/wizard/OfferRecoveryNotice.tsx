import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';

/** The answer to a new offer was lost: staff asks what happened before offering again. */
export function OfferRecoveryNotice({
    found,
    busy,
    onOpenFound,
    onRecover
}: {
    readonly found: string | null;
    readonly busy: boolean;
    readonly onOpenFound: (agreementId: string) => void;
    readonly onRecover: () => void;
}) {
    const { t } = useTranslations();
    return (
        <div role="alert">
            <p>{t('admin-billing.agreements.review.uncertain')}</p>
            {found && <p>{t('admin-billing.agreements.review.found')}</p>}
            {found && (
                <Button onClick={() => onOpenFound(found)}>
                    {t('admin-billing.agreements.review.openFound')}
                </Button>
            )}
            <Button
                disabled={busy}
                onClick={onRecover}
            >
                {t('admin-billing.agreements.review.recover')}
            </Button>
        </div>
    );
}
