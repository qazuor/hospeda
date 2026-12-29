/**
 * RestoreRowButton — reusable restore action with a plain confirmation dialog (HOS-3818).
 *
 * Sibling of `DeleteRowButton`: same props, shown in its place on a deleted row. The restore
 * hook must invalidate the lists on success. The API answers 200 both when it restored the row
 * and when another operator had already done it, so the refetched list has the last word and the
 * message only states what is true in both cases: it is active again.
 */

import type { TranslationKey } from '@repo/i18n';
import { RotateCcwIcon } from '@repo/icons';
import type { PermissionEnum } from '@repo/schemas';
import { useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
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
import { useToast } from '@/components/ui/ToastProvider';
import { useTranslations } from '@/hooks/use-translations';
import { translateRefusalReason } from '@/lib/errors';
import { adminLogger } from '@/utils/logger';

interface RestoreMutationLike {
    readonly mutateAsync: (id: string) => Promise<unknown>;
    readonly isPending: boolean;
}

/** Props for {@link RestoreRowButton}. */
export interface RestoreRowButtonProps {
    /** Entity ID to restore. */
    readonly entityId: string;
    /** Human-readable entity name shown in the confirmation copy. */
    readonly entityName: string;
    /** Singular entity label used in the texts. E.g. "Ubicación". */
    readonly entityLabel: string;
    /** Permission required to see the action. The API checks it again. */
    readonly permission: PermissionEnum;
    /**
     * React hook returning the restore mutation. Must be a top-level import: the component
     * invokes it once per render.
     */
    readonly useRestoreMutation: () => RestoreMutationLike;
    /**
     * Visual variant.
     * - `icon`: table rows (icon-only button).
     * - `full`: detail page action headers (icon + label).
     * - `responsive`: icon-only on small screens, icon + label on `sm` and up.
     */
    readonly variant?: 'icon' | 'full' | 'responsive';
    /** Grammatical gender of the entity label. Defaults to `'m'`. */
    readonly entityGender?: 'm' | 'f';
    /**
     * Optional i18n key with a consequence the operator must know before confirming
     * (e.g. a published event reappears on the public site, HOS-3816). Rendered under
     * the confirmation message.
     */
    readonly confirmMessageNoteKey?: TranslationKey;
}

/**
 * Renders a restore button gated by `permission`, asks for confirmation and runs
 * `useRestoreMutation`. On error it shows the reason and leaves the row as it is.
 */
export function RestoreRowButton({
    entityId,
    entityName,
    entityLabel,
    permission,
    useRestoreMutation,
    variant = 'icon',
    entityGender = 'm',
    confirmMessageNoteKey
}: RestoreRowButtonProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const [open, setOpen] = useState(false);
    const mutation = useRestoreMutation();

    const handleConfirm = async () => {
        try {
            await mutation.mutateAsync(entityId);
            addToast({
                title: entityName || entityLabel,
                message: t(
                    entityGender === 'f'
                        ? 'admin-entities.messages.activeAgainFeminine'
                        : 'admin-entities.messages.activeAgain'
                ),
                variant: 'success'
            });
        } catch (error) {
            adminLogger.error('[RestoreRowButton] Failed to restore', { entityId, error });
            const title = t('admin-entities.messages.error.restore', { entity: entityLabel });
            addToast({
                title,
                message: translateRefusalReason({
                    error,
                    t,
                    fallback: error instanceof Error ? error.message : title
                }),
                variant: 'error'
            });
        }
    };

    const label = t('admin-entities.actions.restore');
    const isIcon = variant === 'icon';

    return (
        <PermissionGate permissions={[permission]}>
            <button
                type="button"
                onClick={() => setOpen(true)}
                disabled={mutation.isPending}
                title={isIcon ? label : undefined}
                aria-label={`${label} ${entityName}`}
                className={
                    isIcon
                        ? 'inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50'
                        : 'inline-flex items-center gap-2 rounded-md border px-2 py-1.5 font-medium text-sm transition-colors hover:bg-accent disabled:opacity-50 sm:px-3'
                }
            >
                <RotateCcwIcon size={16} />
                {!isIcon && (
                    <span className={variant === 'responsive' ? 'hidden sm:inline' : undefined}>
                        {label}
                    </span>
                )}
            </button>
            <AlertDialog
                open={open}
                onOpenChange={setOpen}
            >
                <AlertDialogContent data-testid="restore-confirm-dialog">
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('admin-entities.confirmations.restore.title', {
                                entity: entityLabel
                            })}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('admin-entities.confirmations.restore.message', {
                                name: entityName || entityLabel
                            })}
                            {confirmMessageNoteKey && (
                                <span className="mt-1 block">{t(confirmMessageNoteKey)}</span>
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>
                            {t('admin-entities.confirmations.restore.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction onClick={() => void handleConfirm()}>
                            {t('admin-entities.confirmations.restore.confirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </PermissionGate>
    );
}
