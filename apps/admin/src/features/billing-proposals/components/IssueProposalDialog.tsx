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

/** Confirms the irreversible transition from an editable draft to an issued version. */
export function IssueProposalDialog({
    open,
    busy,
    onOpenChange,
    onConfirm,
    onCloseAutoFocus
}: {
    readonly open: boolean;
    readonly busy: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly onConfirm: () => void;
    readonly onCloseAutoFocus?: (event: Event) => void;
}) {
    const { t } = useTranslations();
    return (
        <AlertDialog
            open={open}
            onOpenChange={(next) => {
                if (!busy) onOpenChange(next);
            }}
        >
            <AlertDialogContent
                onCloseAutoFocus={onCloseAutoFocus}
                onEscapeKeyDown={(event) => {
                    if (busy) event.preventDefault();
                }}
            >
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        {t('admin-commercial-proposals.actions.issue')}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        {t('admin-commercial-proposals.actions.issueConfirmation')}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={busy}>
                        {t('admin-commercial-proposals.common.cancel')}
                    </AlertDialogCancel>
                    <AlertDialogAction
                        disabled={busy}
                        onClick={(event) => {
                            event.preventDefault();
                            onConfirm();
                        }}
                    >
                        {t('admin-commercial-proposals.common.confirm')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
