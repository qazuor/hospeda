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
import { useTranslations } from '@/hooks/use-translations';
import { type UseUnsavedChangesInput, useUnsavedChanges } from '@/hooks/use-unsaved-changes';

/** Props for {@link UnsavedChangesGuard}. */
export interface UnsavedChangesGuardProps extends UseUnsavedChangesInput {
    /** What is being edited, with its determiner («este usuario»), to name it in the text. */
    readonly entityLabel?: string;
}

/**
 * Asks for confirmation before leaving a screen with unsaved changes.
 *
 * Mount it anywhere inside the route of the form. It covers every navigation of
 * the router (links, sidebar, browser back) and the closing of the tab.
 */
export function UnsavedChangesGuard({ isDirty, isSaving, entityLabel }: UnsavedChangesGuardProps) {
    const { isBlocked, stay, leave } = useUnsavedChanges({ isDirty, isSaving });
    return (
        <UnsavedChangesConfirmation
            open={isBlocked}
            stay={stay}
            leave={leave}
            entityLabel={entityLabel}
        />
    );
}

/** Shared confirmation for navigation and dialog dismissal. */
export function UnsavedChangesConfirmation({
    open,
    stay,
    leave,
    entityLabel
}: {
    readonly open: boolean;
    readonly stay: () => void;
    readonly leave: () => void;
    readonly entityLabel?: string;
}) {
    const { t } = useTranslations();
    return (
        <AlertDialog open={open}>
            <AlertDialogContent
                onEscapeKeyDown={(event) => {
                    event.preventDefault();
                    stay();
                }}
            >
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('admin-common.unsavedChanges.title')}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {entityLabel
                            ? t('admin-common.unsavedChanges.messageFor', { entity: entityLabel })
                            : t('admin-common.unsavedChanges.message')}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel onClick={stay}>
                        {t('admin-common.unsavedChanges.stay')}
                    </AlertDialogCancel>
                    <AlertDialogAction onClick={leave}>
                        {t('admin-common.unsavedChanges.leave')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
