import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { translateRefusalReason } from '@/lib/errors';
import { readApiRefusal } from '@/lib/errors/read-api-refusal';
import { type MailRow, useResendMail } from '../hooks';

const refusalKeys = {
    MAIL_NOT_RESENDABLE: 'admin-pages.outgoingMail.detail.notInQueue',
    MAIL_ADDRESS_BOUNCED: 'admin-pages.outgoingMail.resend.bounced',
    MAIL_ACCOUNT_CLOSED: 'admin-pages.outgoingMail.resend.closed',
    MAIL_STILL_QUEUED: 'admin-pages.outgoingMail.detail.stillQueued'
} as const;

function refusalKey(error: unknown) {
    const reason = readApiRefusal(error)?.reason;
    return reason && Object.hasOwn(refusalKeys, reason)
        ? refusalKeys[reason as keyof typeof refusalKeys]
        : 'admin-pages.outgoingMail.resend.error';
}

/** Confirms a resend without exposing stored template data or provider errors. */
export function ResendMailButton({ mail }: { readonly mail: MailRow }) {
    const { t } = useTranslations();
    const allowed = useHasPermission(PermissionEnum.DIRECT_EMAIL_SEND);
    const resend = useResendMail({ id: mail.id });
    const [requestId, setRequestId] = useState<string | null>(null);
    // Two clicks can land before the pending state renders; only the first one sends.
    const sending = useRef(false);

    if (!mail.resendable) {
        const reason = mail.resendBlockedReason;
        return (
            <p>
                {t(
                    reason === 'still_queued'
                        ? 'admin-pages.outgoingMail.detail.stillQueued'
                        : reason === 'not_in_queue'
                          ? 'admin-pages.outgoingMail.detail.notInQueue'
                          : 'admin-pages.outgoingMail.detail.notResendable'
                )}
            </p>
        );
    }
    if (!allowed) return null;

    return (
        <div className="space-y-2">
            {resend.data && (
                <div role="status">
                    <p>{t('admin-pages.outgoingMail.resend.queued')}</p>
                    <Link
                        className="text-primary underline"
                        to="/comunicacion/correo-saliente"
                        search={(previous) => ({ ...previous, mail: resend.data?.id })}
                    >
                        {t('admin-pages.outgoingMail.resend.view')}
                    </Link>
                </div>
            )}
            <AlertDialog
                open={requestId !== null}
                onOpenChange={(open) => {
                    if (open) {
                        resend.reset();
                        setRequestId(crypto.randomUUID());
                    } else if (!resend.isPending) setRequestId(null);
                }}
            >
                <AlertDialogTrigger asChild>
                    <Button>{t('admin-pages.outgoingMail.resend.action')}</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('admin-pages.outgoingMail.resend.action')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('admin-pages.outgoingMail.resend.confirm', {
                                recipient: mail.recipient
                            })}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {resend.isError && (
                        <p role="alert">
                            {translateRefusalReason({
                                error: resend.error,
                                t,
                                fallback: t(refusalKey(resend.error))
                            })}
                        </p>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={resend.isPending}>
                            {t('admin-pages.outgoingMail.resend.cancel')}
                        </AlertDialogCancel>
                        <Button
                            disabled={resend.isPending}
                            onClick={() => {
                                if (!requestId || sending.current) return;
                                sending.current = true;
                                resend.mutate(
                                    { requestId },
                                    {
                                        onSuccess: () => setRequestId(null),
                                        onSettled: () => {
                                            sending.current = false;
                                        }
                                    }
                                );
                            }}
                        >
                            {t('admin-pages.outgoingMail.resend.submit')}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
