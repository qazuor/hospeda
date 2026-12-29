import {
    type CommercialProposalDetail,
    type CommercialProposalEmailPreviewInput,
    CommercialProposalEmailPreviewInputSchema,
    CommercialProposalSendInputSchema,
    type CommercialProposalVersion,
    PermissionEnum
} from '@repo/schemas';
import { getLocalDateString, type TiptapDocument } from '@repo/utils';
import { useForm, useStore } from '@tanstack/react-form';
import { useEffect, useRef, useState } from 'react';
import { RichTextEditor, type RichTextEditorHandle } from '@/components/newsletter/RichTextEditor';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthContext } from '@/hooks/use-auth-context';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { useProposalPdf } from '../../hooks/use-proposal-pdf';
import { useProposalSendHistory } from '../../hooks/use-proposal-send-history';
import { useSendProposal } from '../../hooks/use-send-proposal';
import { openPdfBlob } from '../../lib/open-pdf-blob';
import { getProposalErrorKey, isProposalGone } from '../../lib/proposal-errors';
import { formatProposalInstant } from '../../lib/proposal-format';
import { ProposalEmailPreview } from './ProposalEmailPreview';
import { SendProposalResult } from './SendProposalResult';

/** Keep mounted when closed: an uncertain request and its key belong to the page session. */
export function SendProposalDialog({
    proposal,
    version: initialVersion,
    open,
    onOpenChange,
    onGone,
    onRenew
}: {
    readonly proposal: CommercialProposalDetail;
    readonly version: CommercialProposalVersion;
    readonly open: boolean;
    readonly onOpenChange: (open: boolean, uncertain?: boolean) => void;
    readonly onGone: () => void;
    readonly onRenew: () => void;
}) {
    const { t, locale } = useTranslations();
    const { user } = useAuthContext();
    const history = useProposalSendHistory({ id: proposal.id, open });
    const freshVersion = history.detail?.versions.find(
        (item) => item.versionNumber === initialVersion.versionNumber
    );
    const version = freshVersion ?? initialVersion;
    const send = useSendProposal({ id: proposal.id, versionNumber: version.versionNumber });
    const pdf = useProposalPdf();
    const editor = useRef<RichTextEditorHandle>(null);
    const [confirm, setConfirm] = useState<'close' | 'sendAgain' | 'history' | null>(null);
    const historyConfirmed = useRef(false);
    const confirmedAttempts = useRef(new Set<string>());
    const preparing = useRef(false);
    const abandoned = useRef(false);
    const sentValues = useRef<object | null>(null);
    const [checking, setChecking] = useState(false);
    const isOpen = useRef(open);
    isOpen.current = open;
    const uncertainSends = version.sends.filter((attempt) => attempt.status === 'unknown');
    useEffect(() => {
        if (!open) {
            historyConfirmed.current = false;
            confirmedAttempts.current.clear();
        }
    }, [open]);
    const [preview, setPreview] = useState<CommercialProposalEmailPreviewInput | null>(null);
    const [error, setError] = useState<unknown>();
    const [invalid, setInvalid] = useState(false);
    const [gone, setGone] = useState(false);
    const defaults = CommercialProposalEmailPreviewInputSchema.safeParse(proposal.defaultEmail);
    const form = useForm({
        defaultValues: {
            to: version.recipientEmail,
            subject: proposal.defaultEmail?.subject ?? '',
            // Keep the recursive document opaque to TanStack Form's deep field-path types.
            body: JSON.stringify(
                defaults.success ? defaults.data.bodyJson : { type: 'doc', content: [] }
            )
        },
        onSubmit: async ({ value }) => {
            if (unavailable || send.isLocked || preparing.current) return;
            if (
                !historyConfirmed.current &&
                (history.status !== 'ready' || uncertainSends.length > 0)
            ) {
                setConfirm('history');
                return;
            }
            const parsed = CommercialProposalSendInputSchema.safeParse({
                to: value.to,
                subject: value.subject,
                bodyJson: JSON.parse(value.body),
                idempotencyKey: send.session.idempotencyKey
            });
            setInvalid(!parsed.success);
            if (!parsed.success) return;
            setError(undefined);
            setPreview(null);
            preparing.current = true;
            abandoned.current = false;
            setChecking(true);
            try {
                const latest = await history.refresh();
                if (!isOpen.current || abandoned.current) return;
                if (latest.status === 'ready') {
                    const latestVersion = latest.detail.versions.find(
                        (item) => item.versionNumber === initialVersion.versionNumber
                    );
                    if (
                        latest.detail.erasedAt ||
                        !latestVersion ||
                        latestVersion.status !== 'ISSUED' ||
                        (latestVersion.validUntil &&
                            getLocalDateString({ instant: new Date() }) > latestVersion.validUntil)
                    )
                        return;
                    if (
                        latestVersion.sends.some(
                            (attempt) =>
                                attempt.status === 'unknown' &&
                                !confirmedAttempts.current.has(attempt.id)
                        )
                    ) {
                        setConfirm('history');
                        return;
                    }
                } else if (isProposalGone({ error: latest.error })) {
                    setGone(true);
                    return;
                } else if (!historyConfirmed.current) {
                    setConfirm('history');
                    return;
                }
                historyConfirmed.current = false;
                confirmedAttempts.current.clear();
                await send.send({ fields: parsed.data });
            } catch (failure) {
                setError(failure);
            } finally {
                preparing.current = false;
                setChecking(false);
            }
        }
    });
    // TYPE-WORKAROUND: Form and Store resolve different workspace store versions.
    const store = form.store as unknown as Parameters<typeof useStore>[0];
    const state = useStore(store, (value) => value as typeof form.state);
    const failure = error ?? send.error ?? history.error;
    const expired =
        Boolean(
            version.validUntil && getLocalDateString({ instant: new Date() }) > version.validUntil
        ) ||
        Boolean(
            failure &&
                getProposalErrorKey({ error: failure }) ===
                    'admin-commercial-proposals.errors.proposalExpired'
        );
    const allowed = user?.permissions?.includes(PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE) ?? false;
    const unavailable =
        expired ||
        !allowed ||
        gone ||
        Boolean(proposal.erasedAt) ||
        Boolean(history.detail?.erasedAt) ||
        version.status !== 'ISSUED' ||
        history.status === 'loading' ||
        Boolean(history.detail && !freshVersion);
    const erased =
        isProposalGone({ error: failure }) ||
        gone ||
        Boolean(proposal.erasedAt) ||
        Boolean(history.detail?.erasedAt);
    useEffect(() => {
        if (erased) onGone();
    }, [erased, onGone]);
    const hasDraft = () =>
        JSON.stringify(form.state.values) !==
        JSON.stringify(sentValues.current ?? form.options.defaultValues);
    const close = () => {
        if (send.session.status === 'sending' || send.mayHaveLeft) setConfirm('close');
        else {
            // What was sent is no draft; anything else still differing was just discarded.
            if (send.session.status === 'sent') sentValues.current = form.state.values;
            else if (hasDraft()) {
                form.reset();
                sentValues.current = null;
            }
            send.close();
            setPreview(null);
            onOpenChange(false);
        }
    };
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => {
            editor.current?.flush();
            // An uncertain or in-flight send has its own warning, and a sent one has no draft.
            const { status } = send.session;
            if (status === 'sending' || status === 'sent' || send.mayHaveLeft) return false;
            const dirty = hasDraft();
            // Asking to leave stops a send still being prepared, as closing does.
            if (dirty) abandoned.current = true;
            return dirty;
        },
        onOpenChange: (next) => {
            if (!next) close();
        }
    });
    const download = async () => {
        try {
            openPdfBlob({
                pdf: await pdf.mutateAsync({
                    id: proposal.id,
                    number: proposal.number,
                    versionNumber: version.versionNumber
                }),
                tab: null
            });
        } catch (failure) {
            setError(failure);
        }
    };
    if (erased || !allowed) return null;
    return (
        <>
            <Dialog
                open={open}
                onOpenChange={handleOpenChange}
            >
                <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
                    <DialogHeader>
                        <DialogTitle>{t('admin-commercial-proposals.send.title')}</DialogTitle>
                        <DialogDescription>
                            {t('admin-commercial-proposals.send.help')}
                        </DialogDescription>
                    </DialogHeader>
                    <form
                        className="space-y-4"
                        onSubmit={(event) => {
                            event.preventDefault();
                            editor.current?.flush();
                            void form.handleSubmit();
                        }}
                    >
                        <fieldset
                            disabled={send.isLocked || unavailable || checking}
                            className="space-y-4"
                        >
                            <div>
                                <Label htmlFor="proposal-email-to">
                                    {t('admin-commercial-proposals.send.to')}
                                </Label>
                                <Input
                                    id="proposal-email-to"
                                    type="email"
                                    value={state.values.to}
                                    onChange={(event) =>
                                        form.setFieldValue('to', event.target.value)
                                    }
                                />
                            </div>
                            <div>
                                <Label htmlFor="proposal-email-subject">
                                    {t('admin-commercial-proposals.send.subject')}
                                </Label>
                                <Input
                                    id="proposal-email-subject"
                                    value={state.values.subject}
                                    onChange={(event) =>
                                        form.setFieldValue('subject', event.target.value)
                                    }
                                />
                            </div>
                            <RichTextEditor
                                ref={editor}
                                // Only schema-validated defaults and editor documents enter this JSON field.
                                value={JSON.parse(state.values.body) as TiptapDocument}
                                onChange={(value) =>
                                    form.setFieldValue('body', JSON.stringify(value))
                                }
                                enableDynamicBlocks={false}
                                disabled={send.isLocked || unavailable || checking}
                                ariaLabel={t('admin-commercial-proposals.send.message')}
                            />
                        </fieldset>
                        {version.sends
                            .filter(
                                (attempt) =>
                                    ['sent', 'delivered', 'opened', 'bounced'].includes(
                                        attempt.status
                                    ) &&
                                    attempt.to.toLowerCase() ===
                                        state.values.to.trim().toLowerCase()
                            )
                            .map((attempt) => (
                                <p
                                    key={attempt.id}
                                    role="status"
                                >
                                    {t('admin-commercial-proposals.send.previouslySent', {
                                        email: attempt.to,
                                        date: formatProposalInstant({
                                            date: new Date(attempt.createdAt),
                                            locale,
                                            withTime: true
                                        })
                                    })}
                                </p>
                            ))}
                        <p>
                            {t('admin-commercial-proposals.send.attachment', {
                                name: `hospeda-${String(proposal.number).padStart(4, '0')}-v${version.versionNumber}.pdf`,
                                size: version.document?.byteSize ?? 0
                            })}
                        </p>
                        <p>
                            {t('admin-commercial-proposals.send.replyTo', {
                                email: user?.email ?? ''
                            })}
                        </p>
                        {invalid && (
                            <p role="alert">{t('admin-commercial-proposals.send.invalid')}</p>
                        )}
                        {history.status === 'loading' && (
                            <p role="status">
                                {t('admin-commercial-proposals.send.historyLoading')}
                            </p>
                        )}
                        {Boolean(failure) && (
                            <p role="alert">{t(getProposalErrorKey({ error: failure }))}</p>
                        )}
                        {expired && (
                            <Button
                                type="button"
                                onClick={onRenew}
                            >
                                {t('admin-commercial-proposals.answer.renew')}
                            </Button>
                        )}
                        <div className="flex flex-wrap gap-2">
                            <Button
                                type="button"
                                disabled={unavailable || send.session.status === 'sending'}
                                onClick={() => {
                                    editor.current?.flush();
                                    const { subject, body } = form.state.values;
                                    const parsed =
                                        CommercialProposalEmailPreviewInputSchema.safeParse({
                                            subject,
                                            bodyJson: JSON.parse(body)
                                        });
                                    setInvalid(!parsed.success);
                                    if (parsed.success) setPreview(parsed.data);
                                }}
                            >
                                {t('admin-commercial-proposals.send.preview')}
                            </Button>
                            <Button
                                type="submit"
                                disabled={send.isLocked || unavailable || checking || !user?.email}
                            >
                                {t('admin-commercial-proposals.send.submit')}
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => handleOpenChange(false)}
                            >
                                {t('admin-commercial-proposals.send.close')}
                            </Button>
                        </div>
                        {!unavailable && (
                            <SendProposalResult
                                session={send.session}
                                onRetry={() => {
                                    setError(undefined);
                                    send.retry();
                                }}
                                onCheck={() => {
                                    setError(undefined);
                                    void send.checkAgain();
                                }}
                                onSendAgain={() => setConfirm('sendAgain')}
                                onDownload={() => void download()}
                            />
                        )}
                        {preview && !unavailable && (
                            <ProposalEmailPreview
                                id={proposal.id}
                                versionNumber={version.versionNumber}
                                body={preview}
                                onGone={() => setGone(true)}
                            />
                        )}
                    </form>
                </DialogContent>
                {confirmDialog}
            </Dialog>
            <AlertDialog
                open={confirm !== null}
                onOpenChange={(next) => {
                    if (!next) setConfirm(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('admin-commercial-proposals.send.uncertainTitle')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {confirm === 'history' ? (
                                <>
                                    {t(
                                        history.status === 'error'
                                            ? 'admin-commercial-proposals.send.historyUnavailable'
                                            : 'admin-commercial-proposals.send.againConfirmation'
                                    )}
                                    {uncertainSends.map((attempt) => (
                                        <span
                                            className="block"
                                            key={attempt.id}
                                        >
                                            {t('admin-commercial-proposals.send.historyAttempt', {
                                                email: attempt.to,
                                                date: formatProposalInstant({
                                                    date: new Date(attempt.createdAt),
                                                    locale,
                                                    withTime: true
                                                })
                                            })}
                                        </span>
                                    ))}
                                </>
                            ) : (
                                t(
                                    confirm === 'close'
                                        ? 'admin-commercial-proposals.send.closeConfirmation'
                                        : 'admin-commercial-proposals.send.againConfirmation'
                                )
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>
                            {t('admin-commercial-proposals.common.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                if (confirm === 'close') onOpenChange(false, true);
                                else if (confirm === 'history') {
                                    historyConfirmed.current = true;
                                    confirmedAttempts.current = new Set(
                                        uncertainSends.map((attempt) => attempt.id)
                                    );
                                    void form.handleSubmit();
                                } else {
                                    historyConfirmed.current = true;
                                    confirmedAttempts.current = new Set(
                                        uncertainSends.map((attempt) => attempt.id)
                                    );
                                    send.sendAgain({ confirmed: true });
                                }
                                setConfirm(null);
                            }}
                        >
                            {t('admin-commercial-proposals.common.confirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}
