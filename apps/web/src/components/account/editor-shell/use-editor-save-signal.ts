/** Connect any explicit-save form to the shared header chip without a second dirty tracker. */
import { useEffect } from 'react';
import type { useSaveBar } from '@/components/account/ui/use-save-bar';
import { reportEditorAutoSave } from './editor-auto-save-signal';

export function useEditorSaveSignal({ status }: ReturnType<typeof useSaveBar>): void {
    useEffect(() => {
        // The save bar is the one place a result is told (saved or failed); the
        // header chip only mirrors clean / dirty / saving.
        reportEditorAutoSave({
            status: status === 'saved' ? 'clean' : status === 'error' ? 'dirty' : status
        });
    }, [status]);

    useEffect(() => () => reportEditorAutoSave({ status: 'idle' }), []);
}
