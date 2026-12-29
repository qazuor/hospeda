import type { CommercialProposalDraftSaved } from '@repo/schemas';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useIssueProposal } from '../../hooks/use-proposal-mutations';
import { useProposalPdf } from '../../hooks/use-proposal-pdf';
import { openPdfBlob, reservePdfTab } from '../../lib/open-pdf-blob';
import { getProposalErrorKey } from '../../lib/proposal-errors';
import { IssueProposalDialog } from '../IssueProposalDialog';
import { IssuedProposalSend } from '../send/IssuedProposalSend';

/** Sticky draft actions; the editor owns confirmation and persistence. */
export function ProposalActionBar({
    busy,
    blocked,
    onRetryOptions,
    onDiscard,
    onPrepare,
    onIssued,
    onBusyChange,
    onConflict,
    onConflictFocus
}: {
    readonly busy: boolean;
    readonly blocked: 'optionsLoading' | 'optionsError' | 'incomplete' | 'draftUnavailable' | null;
    readonly onRetryOptions: () => void;
    readonly onDiscard: () => void;
    readonly onPrepare?: () => Promise<CommercialProposalDraftSaved | undefined>;
    readonly onIssued?: (id: string, sending?: boolean) => Promise<void>;
    readonly onBusyChange?: (busy: boolean) => void;
    readonly onConflict?: (error: unknown) => Promise<unknown>;
    readonly onConflictFocus?: () => void;
}) {
    const { t } = useTranslations();
    const pdf = useProposalPdf();
    const issue = useIssueProposal();
    const running = useRef(false);
    const focusConflict = useRef(false);
    const [working, setWorking] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [sendAfterIssue, setSendAfterIssue] = useState(false);
    const [issuedId, setIssuedId] = useState<string>();
    const [error, setError] = useState<unknown>();
    const execute = async (action: 'preview' | 'issue' | 'download', tab: Window | null = null) => {
        if (running.current || busy || blocked) {
            tab?.close();
            return;
        }
        running.current = true;
        focusConflict.current = false;
        setWorking(true);
        onBusyChange?.(true);
        setError(undefined);
        try {
            const saved = await onPrepare?.();
            if (!saved) {
                tab?.close();
                return;
            }
            if (action === 'issue') {
                const issued = await issue.mutateAsync({
                    id: saved.id,
                    body: {
                        expectedUpdatedAt:
                            saved.updatedAt instanceof Date
                                ? saved.updatedAt.toISOString()
                                : saved.updatedAt
                    }
                });
                setConfirm(false);
                if (sendAfterIssue) setIssuedId(issued.id);
                if (sendAfterIssue) await onIssued?.(issued.id, true);
                else await onIssued?.(issued.id);
            } else {
                openPdfBlob({ pdf: await pdf.mutateAsync(saved), tab });
            }
        } catch (failure) {
            tab?.close();
            setError(failure);
            const key = getProposalErrorKey({ error: failure });
            if (
                key === 'admin-commercial-proposals.errors.proposalDraftChanged' ||
                key === 'admin-commercial-proposals.errors.proposalNoDraft'
            ) {
                focusConflict.current = true;
                setConfirm(false);
                await onConflict?.(failure);
            }
        } finally {
            running.current = false;
            setWorking(false);
            onBusyChange?.(false);
        }
    };
    if (issuedId)
        return (
            <IssuedProposalSend
                id={issuedId}
                onClose={() => void onIssued?.(issuedId)}
            />
        );
    return (
        <footer className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t bg-background p-4">
            <Button
                type="submit"
                disabled={busy || working || Boolean(blocked)}
                aria-describedby={blocked ? 'proposal-save-blocked' : undefined}
            >
                {t('admin-commercial-proposals.editor.save')}
            </Button>
            <Button
                type="button"
                variant="outline"
                disabled={busy || working}
                onClick={onDiscard}
            >
                {t('admin-commercial-proposals.editor.discard')}
            </Button>
            {onPrepare && (
                <>
                    <Button
                        type="button"
                        disabled={busy || working || Boolean(blocked)}
                        onClick={() => {
                            if (!running.current) void execute('preview', reservePdfTab());
                        }}
                    >
                        {t('admin-commercial-proposals.actions.preview')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={busy || working || Boolean(blocked)}
                        onClick={() => void execute('download')}
                    >
                        {t('admin-commercial-proposals.detail.download')}
                    </Button>
                    <Button
                        type="button"
                        disabled={busy || working || Boolean(blocked)}
                        onClick={() => {
                            setSendAfterIssue(false);
                            setConfirm(true);
                        }}
                    >
                        {t('admin-commercial-proposals.actions.issue')}
                    </Button>
                    <Button
                        type="button"
                        disabled={busy || working || Boolean(blocked)}
                        onClick={() => {
                            setSendAfterIssue(true);
                            setConfirm(true);
                        }}
                    >
                        {t('admin-commercial-proposals.send.issueAndSend')}
                    </Button>
                </>
            )}
            {Boolean(error) && <p role="alert">{t(getProposalErrorKey({ error }))}</p>}
            <IssueProposalDialog
                open={confirm}
                busy={working}
                onOpenChange={setConfirm}
                onConfirm={() => void execute('issue')}
                onCloseAutoFocus={(event) => {
                    if (focusConflict.current && onConflictFocus) {
                        event.preventDefault();
                        onConflictFocus();
                        focusConflict.current = false;
                    }
                }}
            />
            {blocked && (
                <p
                    id="proposal-save-blocked"
                    role="status"
                >
                    {t(`admin-commercial-proposals.editor.${blocked}`)}
                </p>
            )}
            {blocked === 'optionsError' && (
                <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={onRetryOptions}
                >
                    {t('admin-commercial-proposals.editor.retryOptions')}
                </Button>
            )}
        </footer>
    );
}
