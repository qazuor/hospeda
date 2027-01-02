/**
 * @file GroupSendProgress.tsx
 * @description How a direct email to a group goes (HOS-3843): state, progress bar, people by
 * result, why it stopped, and the button to stop it for good.
 */

import { type DirectEmailGroupProgress, PermissionEnum } from '@repo/schemas';
import { useState } from 'react';
import { DeleteConfirmDialog } from '@/components/shared/DeleteConfirmDialog';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { getDirectEmailErrorKey } from '@/hooks/direct-email';
import {
    isGroupSendRunning,
    useGroupSendProgress,
    useStopGroupSend
} from '@/hooks/direct-email/use-direct-email-group';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { isApiError } from '@/lib/errors';
import { formatDateWithTime } from '@/lib/format-helpers';
import { GROUP_RESULTS } from './group-send';

/** Reasons the API gives. Any other one gets a text without its code. */
const STOP_REASON_KEYS = {
    operator: 'admin-direct-email.group.stopReason.operator',
    provider_errors: 'admin-direct-email.group.stopReason.providerErrors'
} as const;

function stopReasonKey(reason: string | null) {
    return reason !== null && Object.hasOwn(STOP_REASON_KEYS, reason)
        ? STOP_REASON_KEYS[reason as keyof typeof STOP_REASON_KEYS]
        : 'admin-direct-email.group.stopReason.unknown';
}

/** People who already have a result, and the share of the list they are. Never rounds up to 100. */
function readResolved({ total, counts }: Pick<DirectEmailGroupProgress, 'total' | 'counts'>) {
    const resolved = Math.max(0, total - counts.pending - counts.sending);
    return { resolved, percent: total === 0 ? 0 : Math.floor((resolved * 100) / total) };
}

/** Props for GroupSendProgress. */
export interface GroupSendProgressProps {
    readonly messageId: string;
    /** Subject of the message being sent, named in the stop confirmation. */
    readonly subjectLine?: string;
}

/**
 * Live progress of a group send.
 *
 * @param props - GroupSendProgressProps
 */
export function GroupSendProgress({ messageId, subjectLine }: GroupSendProgressProps) {
    const { t, tPlural } = useTranslations();
    const { addToast } = useToast();
    const canStop = useHasPermission(PermissionEnum.DIRECT_EMAIL_SEND);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const { data, error, refetch } = useGroupSendProgress({ messageId });
    const stopMutation = useStopGroupSend({ messageId });

    async function handleStop(): Promise<void> {
        setConfirmOpen(false);
        try {
            await stopMutation.mutateAsync();
            addToast({ message: t('admin-direct-email.group.stoppedToast'), variant: 'success' });
        } catch (stopError) {
            const wasOver = isApiError(stopError) && stopError.status === 409;
            addToast({
                message: t(
                    wasOver
                        ? 'admin-direct-email.group.alreadyOver'
                        : getDirectEmailErrorKey({ error: stopError })
                ),
                variant: wasOver ? 'info' : 'error'
            });
        }
    }

    if (!data) {
        return error ? (
            <QueryErrorState
                error={error}
                title={t('admin-direct-email.group.progressError')}
                onRetry={() => void refetch()}
            />
        ) : (
            <p
                role="status"
                className="text-muted-foreground text-sm"
            >
                {t('admin-direct-email.group.progressLoading')}
            </p>
        );
    }

    const { resolved, percent } = readResolved(data);
    const summary = tPlural('admin-direct-email.group.resolved', data.total, { resolved });

    return (
        <section
            className="space-y-4 rounded-lg border bg-card p-4"
            aria-label={t('admin-direct-email.group.progressTitle')}
        >
            {error && (
                <p
                    role="alert"
                    className="text-destructive text-sm"
                >
                    {t('admin-direct-email.group.progressStale')}
                </p>
            )}
            {data.groupStatus === 'stopped' && (
                <p className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
                    {t(stopReasonKey(data.stopReason))}
                </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h3
                    aria-live="polite"
                    className="font-medium text-lg"
                >
                    {t(`admin-direct-email.group.state.${data.groupStatus}` as const)}
                </h3>
                {canStop && isGroupSendRunning(data) && (
                    <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={stopMutation.isPending}
                        onClick={() => setConfirmOpen(true)}
                    >
                        {stopMutation.isPending
                            ? t('admin-direct-email.group.stopping')
                            : t('admin-direct-email.group.stop')}
                    </Button>
                )}
            </div>
            <div className="space-y-1.5">
                <Progress
                    value={percent}
                    aria-valuenow={percent}
                    aria-valuetext={summary}
                    aria-label={t('admin-direct-email.group.progressTitle')}
                />
                <p className="text-muted-foreground text-sm">{summary}</p>
                {data.finishedAt && (
                    <p className="text-muted-foreground text-sm">
                        {t('admin-direct-email.group.finishedAt', {
                            date: formatDateWithTime({ date: data.finishedAt })
                        })}
                    </p>
                )}
            </div>
            <dl
                className="flex flex-wrap gap-x-6 gap-y-2 text-sm"
                data-testid="group-send-totals"
            >
                {GROUP_RESULTS.filter((result) => data.counts[result] > 0).map((result) => (
                    <div
                        key={result}
                        className="flex gap-1.5"
                    >
                        <dt className="text-muted-foreground">
                            {t(`admin-direct-email.group.result.${result}` as const)}:
                        </dt>
                        <dd className="font-medium">{data.counts[result]}</dd>
                    </div>
                ))}
            </dl>
            <DeleteConfirmDialog
                subject={subjectLine ? { name: subjectLine } : 'none'}
                open={confirmOpen}
                onOpenChange={setConfirmOpen}
                title={t('admin-direct-email.group.stopTitle')}
                description={t('admin-direct-email.group.stopDescription')}
                cancelLabel={t('admin-direct-email.group.stopCancel')}
                confirmLabel={t('admin-direct-email.group.stopConfirm')}
                onConfirm={() => void handleStop()}
            />
        </section>
    );
}
