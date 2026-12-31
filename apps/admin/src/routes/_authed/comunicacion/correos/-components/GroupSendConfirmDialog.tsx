/**
 * @file GroupSendConfirmDialog.tsx
 * @description Confirmation of a direct email to a group (HOS-3832). There is no undo, so the
 * admin reads how many people get it and types that number.
 */

import { LoaderIcon } from '@repo/icons';
import {
    DIRECT_EMAIL_GROUP_MAX_RECIPIENTS,
    type DirectEmailAudiencePreview,
    type DirectEmailSegmentKey
} from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { GroupAudiencePreview } from './GroupAudiencePreview';
import {
    estimateMinutes,
    formatCount,
    type GroupSendFailure,
    isSendableCount,
    isTypedCount
} from './group-confirm';
import { findGroupName } from './group-send';
import { useDirectEmailAudience } from './use-direct-email-segments';

/** A failed attempt, with the count that was confirmed. */
export interface FailedGroupSend extends GroupSendFailure {
    readonly confirmedCount: number;
}

/** Props for GroupSendConfirmDialog. */
export interface GroupSendConfirmDialogProps {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly segment: DirectEmailSegmentKey;
    readonly subject: string;
    /** The request is on its way, or was accepted and the screen is about to change. */
    readonly isPending: boolean;
    readonly failure: FailedGroupSend | null;
    /** Called with the preview that is on screen: its count and its revision go together. */
    readonly onConfirm: (preview: DirectEmailAudiencePreview) => void;
}

/**
 * Dialog that asks for the count. What was typed belongs to one reading of the group: another
 * reading, equal or not, asks for it again.
 *
 * @param props - GroupSendConfirmDialogProps
 */
export function GroupSendConfirmDialog({
    open,
    onOpenChange,
    segment,
    subject,
    isPending,
    failure,
    onConfirm
}: GroupSendConfirmDialogProps) {
    const { t, tPlural } = useTranslations();
    const { data, dataUpdatedAt, fetchStatus, isError } = useDirectEmailAudience({ segment });
    const [typed, setTyped] = useState({ text: '', readingAt: 0 });
    const inputRef = useRef<HTMLInputElement>(null);

    const preview = data && fetchStatus === 'idle' && !isError ? data : undefined;
    const count = preview?.recipientCount ?? 0;
    const canAsk = open && isSendableCount({ count });
    const text = preview && typed.readingAt === dataUpdatedAt ? typed.text : '';

    // The field goes away while the group is counted again: give the focus back to it.
    useEffect(() => {
        if (canAsk) inputRef.current?.focus();
    }, [canAsk]);

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => !isPending && text !== '',
        onOpenChange: (next) => {
            if (isPending) return;
            setTyped({ text: '', readingAt: 0 });
            onOpenChange(next);
        }
    });

    function describeFailure({ messageKey, change, confirmedCount }: FailedGroupSend): string {
        const now = preview?.recipientCount ?? change?.count;
        if (!change || now === undefined) {
            return t(messageKey, {
                max: formatCount({ count: DIRECT_EMAIL_GROUP_MAX_RECIPIENTS })
            });
        }
        return now === confirmedCount
            ? tPlural('admin-direct-email.groupConfirm.samePeopleCount', now)
            : tPlural('admin-direct-email.groupConfirm.newCount', now, { before: confirmedCount });
    }

    function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
        event.preventDefault();
        if (isPending || !preview || !canAsk || !isTypedCount({ typed: text, count })) return;
        onConfirm(preview);
    }

    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
                <form
                    onSubmit={handleSubmit}
                    noValidate
                    className="space-y-4"
                >
                    <DialogHeader>
                        <DialogTitle>{t('admin-direct-email.groupConfirm.title')}</DialogTitle>
                        <DialogDescription>
                            {t('admin-direct-email.groupConfirm.description')}
                        </DialogDescription>
                    </DialogHeader>
                    {failure && !isPending && (
                        <p
                            role="alert"
                            className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm"
                        >
                            {describeFailure(failure)}
                        </p>
                    )}
                    <GroupAudiencePreview segment={segment} />
                    {canAsk && (
                        <div className="space-y-3 text-sm">
                            <p>
                                {tPlural('admin-direct-email.groupConfirm.summary', count, {
                                    subject,
                                    group: findGroupName({ segmentKey: segment }) ?? segment
                                })}{' '}
                                {tPlural(
                                    'admin-direct-email.groupConfirm.duration',
                                    estimateMinutes({ count })
                                )}
                            </p>
                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor="direct-email-group-count">
                                    {t('admin-direct-email.groupConfirm.countLabel', { count })}
                                </Label>
                                <Input
                                    ref={inputRef}
                                    id="direct-email-group-count"
                                    inputMode="numeric"
                                    autoComplete="off"
                                    value={text}
                                    onChange={(event) =>
                                        setTyped({
                                            text: event.target.value,
                                            readingAt: dataUpdatedAt
                                        })
                                    }
                                    disabled={isPending}
                                />
                            </div>
                        </div>
                    )}
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenChange(false)}
                            disabled={isPending}
                        >
                            {t('admin-direct-email.groupConfirm.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            disabled={isPending || !canAsk || !isTypedCount({ typed: text, count })}
                        >
                            {isPending && <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />}
                            {isPending
                                ? t('admin-direct-email.groupConfirm.sending')
                                : t('admin-direct-email.groupConfirm.confirm')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
