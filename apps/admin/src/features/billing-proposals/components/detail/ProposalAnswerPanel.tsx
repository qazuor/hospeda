import { type CommercialProposalDetail, PermissionEnum } from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import {
    proposalKeys,
    useAnswerProposal,
    useCreateProposalVersion,
    useUndoProposalAnswer
} from '../../hooks';
import { getProposalActions } from '../../lib/proposal-actions';
import { getProposalErrorKey, isProposalGone } from '../../lib/proposal-errors';
import { ProposalAnswerDialog } from './ProposalAnswerDialog';
import { ProposalVersionActions } from './ProposalVersionActions';

/** State-changing actions for the proposal currently displayed by the detail page. */
export function ProposalAnswerPanel({
    proposal,
    onGone
}: {
    readonly proposal: CommercialProposalDetail;
    readonly onGone?: () => void;
}) {
    const { t } = useTranslations();
    const navigate = useNavigate();
    const permissions = useUserPermissions();
    const client = useQueryClient();
    const answer = useAnswerProposal();
    const undo = useUndoProposalAnswer();
    const version = useCreateProposalVersion();
    const [dialog, setDialog] = useState<{
        action: 'ACCEPTED' | 'REJECTED' | 'undo';
        versionNumber: number;
    } | null>(null);
    const [error, setError] = useState<unknown>();
    const [busy, setBusy] = useState(false);
    const [gone, setGone] = useState(false);
    const lock = useRef(false);
    const opener = useRef<HTMLElement | null>(null);
    const alert = useRef<HTMLParagraphElement>(null);
    const failedAction = useRef(false);
    const latest = [...proposal.versions]
        .filter((entry) => entry.status === 'ISSUED')
        .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    const expired = Boolean(
        latest?.validUntil && getLocalDateString({ instant: new Date() }) > latest.validUntil
    );
    const hasDraft = proposal.versions.some((entry) => entry.status === 'DRAFT');
    const actions = getProposalActions({
        status: proposal.status,
        hasDraft,
        lastIssued: latest ? { isExpired: expired } : null,
        canCreateAgreement: permissions.includes(PermissionEnum.BILLING_MANAGE_AGREEMENTS)
    });
    const expiredError =
        Boolean(error) &&
        getProposalErrorKey({ error }) === 'admin-commercial-proposals.errors.proposalExpired';
    useEffect(() => {
        if (error && !busy && !dialog) alert.current?.focus();
    }, [error, busy, dialog]);
    const failed = async (failure: unknown) => {
        failedAction.current = true;
        setError(failure);
        if (isProposalGone({ error: failure })) {
            setGone(true);
            onGone?.();
            await Promise.all([
                client.resetQueries({ queryKey: proposalKeys.detail({ id: proposal.id }) }),
                client.resetQueries({ queryKey: proposalKeys.lists() })
            ]);
        } else {
            const key = getProposalErrorKey({ error: failure });
            if (
                key === 'admin-commercial-proposals.errors.proposalNotLatestVersion' ||
                key === 'admin-commercial-proposals.errors.proposalDraftExists' ||
                key === 'admin-commercial-proposals.errors.proposalOutcomeAlreadySet' ||
                key === 'admin-commercial-proposals.errors.proposalAlreadyConverted'
            )
                await client.invalidateQueries({
                    queryKey: proposalKeys.detail({ id: proposal.id })
                });
        }
    };
    const perform = async (
        operation:
            | { readonly action: 'newVersion' | 'undo' }
            | {
                  readonly action: 'ACCEPTED' | 'REJECTED';
                  readonly versionNumber: number;
                  readonly note: string;
              }
    ) => {
        if (lock.current) return;
        lock.current = true;
        failedAction.current = false;
        setBusy(true);
        setError(undefined);
        try {
            if (operation.action === 'newVersion') {
                await version.mutateAsync({ id: proposal.id });
                await navigate({
                    to: '/clientes/propuestas/$id/edit',
                    params: { id: proposal.id }
                });
            } else if (operation.action === 'undo') {
                await undo.mutateAsync({ id: proposal.id });
            } else if ('versionNumber' in operation) {
                await answer.mutateAsync({
                    id: proposal.id,
                    body: {
                        outcome: operation.action,
                        versionNumber: operation.versionNumber,
                        note: operation.note || undefined
                    }
                });
            }
        } catch (failure) {
            await failed(failure);
        } finally {
            setDialog(null);
            setBusy(false);
            lock.current = false;
        }
    };
    const create = () => void perform({ action: 'newVersion' });
    const open = (action: 'ACCEPTED' | 'REJECTED' | 'undo') => {
        if (!latest) return;
        failedAction.current = false;
        opener.current = document.activeElement as HTMLElement;
        setDialog({ action, versionNumber: latest.versionNumber });
    };
    if (
        gone ||
        proposal.erasedAt ||
        proposal.status === 'ERASED' ||
        proposal.status === 'CONVERTED'
    )
        return null;
    return (
        <section className="space-y-3">
            {Boolean(error) && (
                <p
                    ref={alert}
                    tabIndex={-1}
                    role="alert"
                >
                    {t(getProposalErrorKey({ error }))}
                </p>
            )}
            <div className="flex flex-wrap gap-2">
                {hasDraft && (
                    <Button asChild>
                        <Link
                            to="/clientes/propuestas/$id/edit"
                            params={{ id: proposal.id }}
                        >
                            {t('admin-commercial-proposals.editor.editDraft')}
                        </Link>
                    </Button>
                )}
                {actions.includes('convert') && (
                    <Button asChild>
                        <Link
                            to={ADMIN_ROUTES.proposals.convert}
                            params={{ id: proposal.id }}
                        >
                            {t('admin-commercial-proposals.convert.createAgreement')}
                        </Link>
                    </Button>
                )}
                {!hasDraft && actions.includes('accept') && (
                    <Button
                        type="button"
                        disabled={busy}
                        onClick={() => open('ACCEPTED')}
                    >
                        {t('admin-commercial-proposals.answer.accept')}
                    </Button>
                )}
                {!hasDraft && actions.includes('reject') && (
                    <Button
                        type="button"
                        disabled={busy}
                        onClick={() => open('REJECTED')}
                    >
                        {t('admin-commercial-proposals.answer.reject')}
                    </Button>
                )}
                {!hasDraft && actions.includes('undo') && (
                    <Button
                        type="button"
                        disabled={busy}
                        onClick={() => open('undo')}
                    >
                        {t('admin-commercial-proposals.answer.undo')}
                    </Button>
                )}
                {!hasDraft &&
                    (actions.includes('renew') ||
                        actions.includes('newVersion') ||
                        expiredError) && (
                        <ProposalVersionActions
                            renew={actions.includes('renew') || expiredError}
                            busy={busy}
                            onCreate={create}
                        />
                    )}
            </div>
            {dialog && (
                <ProposalAnswerDialog
                    action={dialog.action}
                    versionNumber={dialog.versionNumber}
                    expiredAcceptance={
                        dialog.action === 'undo' && proposal.outcome === 'ACCEPTED' && expired
                    }
                    onClose={() => {
                        if (!busy) setDialog(null);
                    }}
                    returnFocus={() => {
                        opener.current?.focus();
                        if (failedAction.current) alert.current?.focus();
                    }}
                    onConfirm={(note) =>
                        perform(
                            dialog.action === 'undo'
                                ? { action: 'undo' }
                                : {
                                      action: dialog.action,
                                      versionNumber: dialog.versionNumber,
                                      note
                                  }
                        )
                    }
                />
            )}
        </section>
    );
}
