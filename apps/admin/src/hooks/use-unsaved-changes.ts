/**
 * Blocks leaving a screen while it has unsaved changes.
 */

import { useBlocker } from '@tanstack/react-router';

/** Input for {@link useUnsavedChanges}. */
export interface UseUnsavedChangesInput {
    /**
     * Whether there is something to lose. A function, not a value: a screen that
     * navigates right after saving does it before React renders the clean state,
     * and a value captured earlier would block that navigation.
     */
    readonly isDirty: () => boolean;
    /** Whether a save is in flight. Its own navigation must not be blocked. */
    readonly isSaving: () => boolean;
}

/** What {@link useUnsavedChanges} returns. */
export interface UseUnsavedChangesResult {
    /** A navigation is on hold, waiting for `stay` or `leave`. */
    readonly isBlocked: boolean;
    /** Cancel the navigation and keep editing. */
    readonly stay: () => void;
    /** Let the navigation go on, losing the changes. */
    readonly leave: () => void;
}

/**
 * Puts on hold any navigation to another screen while there are unsaved
 * changes, and makes the browser ask before closing or reloading the tab (its
 * wording cannot be changed). Navigations inside the same path, such as a tab
 * or a filter kept in the search params, are never blocked.
 *
 * @param input - How to read the dirty and saving states
 * @returns The state of the navigation on hold and how to resolve it
 */
export function useUnsavedChanges({
    isDirty,
    isSaving
}: UseUnsavedChangesInput): UseUnsavedChangesResult {
    const { proceed, reset, status } = useBlocker({
        shouldBlockFn: ({ current, next }) =>
            current.pathname !== next.pathname && isDirty() && !isSaving(),
        enableBeforeUnload: () => isDirty(),
        withResolver: true
    });

    return {
        isBlocked: status === 'blocked',
        stay: () => reset?.(),
        leave: () => proceed?.()
    };
}
