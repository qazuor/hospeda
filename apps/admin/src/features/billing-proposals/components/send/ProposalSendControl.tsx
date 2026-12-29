import {
    type CommercialProposalDetail,
    type CommercialProposalVersion,
    PermissionEnum
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuthContext } from '@/hooks/use-auth-context';
import { useTranslations } from '@/hooks/use-translations';
import { useCreateProposalVersion } from '../../hooks/use-proposal-mutations';
import { getProposalErrorKey, isProposalGone } from '../../lib/proposal-errors';
import { SendProposalDialog } from './SendProposalDialog';

/** Owns the dialog lifetime, including closed uncertain sessions. */
export function ProposalSendControl({
    proposal,
    onGone,
    initiallyOpen = false,
    onClose
}: {
    readonly proposal: CommercialProposalDetail;
    readonly onGone: () => void;
    readonly initiallyOpen?: boolean;
    readonly onClose?: () => void;
}) {
    const { t } = useTranslations();
    const { user } = useAuthContext();
    const allowed = user?.permissions?.includes(PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE) ?? false;
    const latest = [...proposal.versions]
        .filter((version) => version.status === 'ISSUED')
        .sort((a, b) => b.versionNumber - a.versionNumber)[0];
    const [selected, setSelected] = useState<CommercialProposalVersion | undefined>(() =>
        initiallyOpen ? latest : undefined
    );
    const [open, setOpen] = useState(initiallyOpen);
    const [error, setError] = useState<unknown>();
    const renew = useCreateProposalVersion();
    const navigate = useNavigate();
    const expired =
        !latest?.validUntil || getLocalDateString({ instant: new Date() }) > latest.validUntil;
    if (!allowed || proposal.erasedAt) return null;
    return (
        <>
            {!expired && latest && (
                <Button
                    type="button"
                    onClick={() => {
                        if (!selected) setSelected(latest);
                        setOpen(true);
                    }}
                >
                    {t('admin-commercial-proposals.send.title')}
                </Button>
            )}
            {Boolean(error) && <p role="alert">{t(getProposalErrorKey({ error }))}</p>}
            {selected && (
                <SendProposalDialog
                    proposal={proposal}
                    version={selected}
                    open={open}
                    onGone={onGone}
                    onOpenChange={(next, uncertain) => {
                        setOpen(next);
                        if (!next && !uncertain) onClose?.();
                    }}
                    onRenew={() => {
                        if (renew.isPending) return;
                        void (async () => {
                            try {
                                if (
                                    !proposal.versions.some((version) => version.status === 'DRAFT')
                                )
                                    await renew.mutateAsync({ id: proposal.id });
                                await navigate({
                                    to: '/clientes/propuestas/$id/edit',
                                    params: { id: proposal.id }
                                });
                            } catch (failure) {
                                setError(failure);
                                if (isProposalGone({ error: failure })) onGone();
                            }
                        })();
                    }}
                />
            )}
        </>
    );
}
