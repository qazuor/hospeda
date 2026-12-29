import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import type { ProposalSendSession } from '../../lib/proposal-send-session';

/** Distinguishes confirmed delivery outcomes from an uncertain attempt. */
export function SendProposalResult({
    session,
    onRetry,
    onCheck,
    onSendAgain,
    onDownload
}: {
    readonly session: ProposalSendSession;
    readonly onRetry: () => void;
    readonly onCheck: () => void;
    readonly onSendAgain: () => void;
    readonly onDownload: () => void;
}) {
    const { t } = useTranslations();
    if (session.status === 'editing') return null;
    return (
        <div className="space-y-2">
            <p role="status">{t(`admin-commercial-proposals.send.result.${session.status}`)}</p>
            {session.status === 'failed' && session.error && <p role="alert">{session.error}</p>}
            {(session.status === 'failed' ||
                session.status === 'suppressed' ||
                session.status === 'skipped') && (
                <Button
                    type="button"
                    onClick={onRetry}
                >
                    {t('admin-commercial-proposals.send.retry')}
                </Button>
            )}
            {session.status === 'suppressed' && (
                <Button
                    type="button"
                    onClick={onDownload}
                >
                    {t('admin-commercial-proposals.detail.download')}
                </Button>
            )}
            {session.status === 'unknown' && (
                <>
                    <Button
                        type="button"
                        onClick={onCheck}
                    >
                        {t('admin-commercial-proposals.send.checkAgain')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={onSendAgain}
                    >
                        {t('admin-commercial-proposals.send.sendAgain')}
                    </Button>
                </>
            )}
        </div>
    );
}
