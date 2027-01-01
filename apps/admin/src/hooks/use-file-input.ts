import { type ChangeEvent, type RefObject, useCallback, useRef } from 'react';

/** What {@link useFileInput} returns. */
export interface UseFileInputResult {
    /** Goes on the hidden file input. */
    readonly inputRef: RefObject<HTMLInputElement | null>;
    /** Opens the file picker of the system. */
    readonly open: () => void;
    /** Goes on the `onChange` of the input. */
    readonly handleChange: (event: ChangeEvent<HTMLInputElement>) => void;
}

/**
 * Hidden file-input trigger. Opens the OS file picker and calls `onFile` with
 * the selected File.
 *
 * @param onFile - Takes the file the person chose
 */
export function useFileInput(onFile: (file: File) => void): UseFileInputResult {
    const inputRef = useRef<HTMLInputElement>(null);

    const open = useCallback(() => {
        inputRef.current?.click();
    }, []);

    const handleChange = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            const file = event.target.files?.[0];
            if (file) {
                onFile(file);
                // Reset so the same file can be re-selected after a failed upload
                event.target.value = '';
            }
        },
        [onFile]
    );

    return { inputRef, open, handleChange };
}
