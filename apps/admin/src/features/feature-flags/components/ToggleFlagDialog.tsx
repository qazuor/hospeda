import type { TranslationKey } from '@repo/i18n';
import { FEATURE_FLAG_REASON_MAX_LENGTH, type FeatureFlagAdmin } from '@repo/schemas';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { translateRefusalReason } from '@/lib/errors';
import { useToggleFeatureFlag } from '../hooks/useFeatureFlags';
import { getFlagState } from '../lib/flag-state';

/** Props for {@link ToggleFlagDialog}. */
export interface ToggleFlagDialogProps {
    /** The flag to cut, or to reactivate when it is already cut. */
    readonly flag: FeatureFlagAdmin;
    readonly onClose: () => void;
}

/**
 * Asks before cutting or reactivating a flag, with an optional reason for its history.
 * Mount it only while it is open, so each opening starts without a reason.
 */
export function ToggleFlagDialog({ flag, onClose }: ToggleFlagDialogProps) {
    const { t } = useTranslations();
    const [reason, setReason] = useState('');
    const toggle = useToggleFeatureFlag();

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => reason.trim() !== '',
        onOpenChange: (open) => {
            // While saving it stays open: a failure must have where to show.
            if (!open && !toggle.isPending) onClose();
        }
    });

    const text = (key: string, params?: Record<string, unknown>) =>
        t(`admin-pages.featureFlags.${key}` as TranslationKey, params);
    const isCutting = flag.isActive;
    const nextState = getFlagState({ flag: { ...flag, isActive: true } });

    const save = () =>
        toggle.mutate(
            { id: flag.id, isActive: !isCutting, reason: reason.trim() || undefined },
            { onSuccess: onClose }
        );

    return (
        <Dialog
            open={true}
            onOpenChange={handleOpenChange}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {text(isCutting ? 'dialog.cutTitle' : 'dialog.reactivateTitle', {
                            name: flag.key
                        })}
                    </DialogTitle>
                    <DialogDescription>
                        {isCutting
                            ? text('dialog.cutDescription')
                            : text('dialog.reactivateDescription', {
                                  state: text(`states.${nextState}`)
                              })}
                    </DialogDescription>
                </DialogHeader>

                <div className="flex flex-col gap-2">
                    <Label htmlFor="flag-toggle-reason">{text('dialog.reasonLabel')}</Label>
                    <Textarea
                        id="flag-toggle-reason"
                        aria-describedby="flag-toggle-reason-help"
                        rows={3}
                        maxLength={FEATURE_FLAG_REASON_MAX_LENGTH}
                        value={reason}
                        disabled={toggle.isPending}
                        onChange={(event) => setReason(event.target.value)}
                    />
                    <p
                        id="flag-toggle-reason-help"
                        className="text-muted-foreground text-xs"
                    >
                        {text('dialog.reasonHelp')}
                    </p>
                </div>

                {toggle.isError && (
                    <p
                        role="alert"
                        className="text-destructive text-sm"
                    >
                        {translateRefusalReason({
                            error: toggle.error,
                            t,
                            fallback: text('dialog.error')
                        })}
                    </p>
                )}

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={toggle.isPending}
                        onClick={() => handleOpenChange(false)}
                    >
                        {text('dialog.cancel')}
                    </Button>
                    <Button
                        type="button"
                        variant={isCutting ? 'destructive' : 'default'}
                        disabled={toggle.isPending}
                        onClick={save}
                    >
                        {text(isCutting ? 'cut' : 'reactivate')}
                    </Button>
                </DialogFooter>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
