import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';

/** A new version and renewal use the same operation with status-specific copy. */
export function ProposalVersionActions({
    renew,
    busy,
    onCreate
}: {
    readonly renew: boolean;
    readonly busy: boolean;
    readonly onCreate: () => void;
}) {
    const { t } = useTranslations();
    return (
        <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onCreate}
        >
            {t(
                renew
                    ? 'admin-commercial-proposals.answer.renew'
                    : 'admin-commercial-proposals.answer.newVersion'
            )}
        </Button>
    );
}
