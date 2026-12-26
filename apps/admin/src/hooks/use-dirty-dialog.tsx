import { useState } from 'react';
import { UnsavedChangesConfirmation } from '@/components/shared/UnsavedChangesGuard';

/** Guard non-save close requests from a controlled form dialog. */
export function useDirtyDialog({
    isDirty,
    onOpenChange
}: {
    readonly isDirty: () => boolean;
    readonly onOpenChange: (open: boolean) => void;
}) {
    const [confirmOpen, setConfirmOpen] = useState(false);

    function handleOpenChange(open: boolean) {
        if (!open && isDirty()) {
            setConfirmOpen(true);
            return;
        }
        setConfirmOpen(false);
        onOpenChange(open);
    }

    return {
        handleOpenChange,
        confirmDialog: (
            <UnsavedChangesConfirmation
                open={confirmOpen}
                stay={() => setConfirmOpen(false)}
                leave={() => {
                    setConfirmOpen(false);
                    onOpenChange(false);
                }}
            />
        )
    };
}
