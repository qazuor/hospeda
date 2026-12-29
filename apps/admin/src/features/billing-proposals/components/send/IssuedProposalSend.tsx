import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useProposalDetail } from '../../hooks/use-proposal-queries';
import { ProposalSendControl } from './ProposalSendControl';

/** Loads the committed version; a failed email never returns to draft editing. */
export function IssuedProposalSend({
    id,
    onClose
}: {
    readonly id: string;
    readonly onClose: () => void;
}) {
    const query = useProposalDetail({ id });
    const { t } = useTranslations();
    if (!query.data || query.data.erasedAt)
        return (
            <div>
                <p role="status">{t('admin-commercial-proposals.send.issuedLoading')}</p>
                <Button
                    type="button"
                    onClick={() => void query.refetch()}
                >
                    {t('admin-commercial-proposals.send.retry')}
                </Button>
                <Button
                    type="button"
                    onClick={onClose}
                >
                    {t('admin-commercial-proposals.send.close')}
                </Button>
            </div>
        );
    return (
        <ProposalSendControl
            proposal={query.data}
            initiallyOpen
            onGone={onClose}
            onClose={onClose}
        />
    );
}
