import type { AdminAgreementDetailResponse, AdminAgreementVersion } from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { useAgreementMutations } from '../../hooks/useAgreementMutations';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { formatAgreementDay } from '../../lib/agreement-format';

const inputSchema = z.object({ locale: z.enum(['es', 'en', 'pt']) });
type IssuedLink = { url: string; expiresAt: string; locale: 'es' | 'en' | 'pt' };

/** One-time bearer URL lives only in this mounted component, never in router or query state. */
export function AgreementLinkBlock({
    detail,
    version
}: {
    readonly detail: AdminAgreementDetailResponse;
    readonly version: AdminAgreementVersion;
}) {
    const { t, locale } = useTranslations();
    const { issueLink, revokeLink } = useAgreementMutations({ agreementId: detail.agreementId });
    const [issued, setIssued] = useState<IssuedLink | null>(null);
    const [confirmation, setConfirmation] = useState<'issue' | 'revoke' | null>(null);
    const [feedback, setFeedback] = useState<'copied' | 'copyFailed' | null>(null);
    const mounted = useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    const busy = issueLink.isPending || revokeLink.isPending;
    const form = useForm({
        defaultValues: { locale: detail.customer.accountLocale ?? 'es' },
        onSubmit: async ({ value }) => {
            const parsed = inputSchema.safeParse(value);
            if (!parsed.success || busy) return;
            revokeLink.reset();
            setIssued(null);
            setFeedback(null);
            issueLink.mutate({
                locale: parsed.data.locale,
                onIssued: (link) => {
                    if (mounted.current) setIssued(link);
                }
            });
        }
    });
    if (version.status !== 'OFFERED') return null;
    const error = issueLink.error ?? revokeLink.error;
    // A used, revoked or lapsed link has no deadline left to announce.
    const expiresAt =
        issued?.expiresAt ?? (detail.link.state === 'OPEN' ? detail.link.expiresAt : null);
    async function copy() {
        if (!issued) return;
        try {
            await navigator.clipboard.writeText(issued.url);
            setFeedback('copied');
        } catch {
            setFeedback('copyFailed');
        }
    }
    function confirm() {
        setFeedback(null);
        if (confirmation === 'issue') void form.handleSubmit();
        else {
            issueLink.reset();
            // Until the server confirms it the link still works, so it stays on screen.
            revokeLink.mutate(undefined, { onSuccess: () => setIssued(null) });
        }
        setConfirmation(null);
    }
    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-billing.agreements.link.title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                <p>{t(`admin-billing.agreements.linkState.${detail.link.state}`)}</p>
                {expiresAt && (
                    <p>
                        {t('admin-billing.agreements.link.expires', {
                            date: formatAgreementDay({ date: expiresAt, locale })
                        })}
                    </p>
                )}
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (detail.link.state === 'NONE' && !issued) void form.handleSubmit();
                        else setConfirmation('issue');
                    }}
                >
                    <form.Field name="locale">
                        {(field) => (
                            <label className="flex flex-col gap-1">
                                {t('admin-billing.agreements.link.locale')}
                                <select
                                    disabled={busy}
                                    value={field.state.value}
                                    onChange={(event) => {
                                        const result = inputSchema.shape.locale.safeParse(
                                            event.target.value
                                        );
                                        if (result.success) field.handleChange(result.data);
                                    }}
                                    className="rounded border p-2"
                                >
                                    <option value="es">
                                        {t('admin-billing.agreements.link.languages.es')}
                                    </option>
                                    <option value="en">
                                        {t('admin-billing.agreements.link.languages.en')}
                                    </option>
                                    <option value="pt">
                                        {t('admin-billing.agreements.link.languages.pt')}
                                    </option>
                                </select>
                            </label>
                        )}
                    </form.Field>
                    <Button
                        type="submit"
                        disabled={busy}
                    >
                        {t(
                            detail.link.state === 'NONE' && !issued
                                ? 'admin-billing.agreements.link.generate'
                                : 'admin-billing.agreements.link.regenerate'
                        )}
                    </Button>
                </form>
                {issued && (
                    <div
                        className="space-y-2"
                        data-sentry-mask="true"
                        data-sentry-block="true"
                    >
                        <p>{t('admin-billing.agreements.link.once')}</p>
                        <input
                            aria-label={t('admin-billing.agreements.link.url')}
                            readOnly
                            value={issued.url}
                            className="w-full rounded border p-2"
                        />
                        <Button
                            disabled={busy}
                            onClick={() => void copy()}
                        >
                            {t(
                                version.paymentMethod === 'CARD'
                                    ? 'admin-billing.agreements.link.copyPayment'
                                    : 'admin-billing.agreements.link.copy'
                            )}
                        </Button>
                    </div>
                )}
                <Button
                    variant="outline"
                    disabled={busy || (detail.link.state === 'NONE' && !issued)}
                    onClick={() => setConfirmation('revoke')}
                >
                    {t('admin-billing.agreements.link.revoke')}
                </Button>
                {feedback && <p role="status">{t(`admin-billing.agreements.link.${feedback}`)}</p>}
                {error && <p role="alert">{agreementErrorMessage({ error, t })}</p>}
                <AlertDialog
                    open={confirmation !== null}
                    onOpenChange={(open) => {
                        if (!open) setConfirmation(null);
                    }}
                >
                    <AlertDialogContent>
                        <AlertDialogTitle>
                            {t(
                                confirmation === 'revoke'
                                    ? 'admin-billing.agreements.link.revoke'
                                    : 'admin-billing.agreements.link.regenerate'
                            )}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('admin-billing.agreements.link.confirmation')}
                        </AlertDialogDescription>
                        <AlertDialogFooter>
                            <AlertDialogCancel>
                                {t('admin-billing.agreements.link.cancel')}
                            </AlertDialogCancel>
                            <AlertDialogAction
                                disabled={busy}
                                onClick={confirm}
                            >
                                {t('admin-billing.agreements.link.confirm')}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </CardContent>
        </Card>
    );
}
