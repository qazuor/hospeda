/**
 * @file GroupSendButton.tsx
 * @description The send button of the compose screen when the email goes to a group (HOS-3832),
 * with its confirmation.
 */

import type { DirectEmailAudiencePreview, DirectEmailSegmentKey } from '@repo/schemas';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { buildGroupSendPayload, type ComposeErrors, type ComposeValues } from './compose-payload';
import { type FailedGroupSend, GroupSendConfirmDialog } from './GroupSendConfirmDialog';
import { isSendableCount, readGroupSendFailure } from './group-confirm';
import { useDirectEmailAudience } from './use-direct-email-segments';
import type { useSendGroupEmail } from './use-send-group-email';

/** Props for GroupSendButton. */
export interface GroupSendButtonProps {
    readonly segment: DirectEmailSegmentKey;
    readonly values: ComposeValues;
    readonly canSend: boolean;
    /** Owned by the form, which stays locked while it runs. */
    readonly mutation: ReturnType<typeof useSendGroupEmail>;
    /** Errors of the subject and the body; `{}` when they are fine. */
    readonly onValidated: (errors: ComposeErrors) => void;
    readonly onSent: (messageId: string) => void;
}

/**
 * Opens the confirmation and sends. Mount it with the group as `key`, so nothing of one group
 * reaches the next one.
 *
 * @param props - GroupSendButtonProps
 */
export function GroupSendButton({
    segment,
    values,
    canSend,
    mutation,
    onValidated,
    onSent
}: GroupSendButtonProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const { data: preview, fetchStatus, isError, refetch } = useDirectEmailAudience({ segment });
    const [open, setOpen] = useState(false);
    const [failure, setFailure] = useState<FailedGroupSend | null>(null);
    // `isPending` arrives with the next render: two clicks in a row would both see it false.
    const inFlight = useRef(false);

    const isLocked = mutation.isPending || mutation.isSuccess;
    const isReady =
        fetchStatus === 'idle' &&
        !isError &&
        isSendableCount({ count: preview?.recipientCount ?? 0 });

    /** The request, or `null` after showing what is wrong in the form. */
    function build(audience: DirectEmailAudiencePreview) {
        const built = buildGroupSendPayload({ values, segment, audience });
        onValidated(built.success ? {} : built.errors);
        if (built.success) return built.payload;
        setOpen(false);
        addToast({ message: t('admin-direct-email.compose.validationFailed'), variant: 'error' });
        return null;
    }

    function handleOpen(): void {
        if (!preview || !build(preview)) return;
        setFailure(null);
        // The numbers may be from minutes ago. The preview inside the dialog counts the group again
        // when it mounts, and nothing can be confirmed until that reading arrives.
        setOpen(true);
    }

    async function handleConfirm(audience: DirectEmailAudiencePreview): Promise<void> {
        if (inFlight.current) return;
        const payload = build(audience);
        if (!payload) return;
        inFlight.current = true;
        setFailure(null);
        try {
            const { messageId } = await mutation.mutateAsync(payload);
            // Stays locked: the form is about to go away.
            onSent(messageId);
        } catch (error) {
            inFlight.current = false;
            const read = readGroupSendFailure({ error });
            setFailure({ ...read, confirmedCount: audience.recipientCount });
            if (read.isPreviewStale) void refetch();
        }
    }

    return (
        <>
            <Button
                type="button"
                disabled={!canSend || !isReady || isLocked}
                onClick={handleOpen}
            >
                {t('admin-direct-email.compose.send')}
            </Button>
            <GroupSendConfirmDialog
                open={open}
                onOpenChange={setOpen}
                segment={segment}
                subject={values.subject.trim()}
                isPending={isLocked}
                failure={failure}
                onConfirm={(audience) => void handleConfirm(audience)}
            />
        </>
    );
}
