import { useFeatureFlag } from './useFeatureFlag';

/**
 * Tells whether the panel offers to report a problem: the item of the user menu, the
 * shortcut and the button of the error screen all ask here.
 *
 * `VITE_FEEDBACK_ENABLED=false` turns it off for the whole build and asks for no flag.
 * Without a session (the sign-in pages) nobody can read the flag, so the report stays on
 * and the API is the one that rejects it when the flag is cut.
 *
 * @param input.hasSession - Whether there is an operator to evaluate the flag for.
 */
export function useCanReportProblem({ hasSession }: { readonly hasSession: boolean }): boolean {
    const isInBuild = import.meta.env.VITE_FEEDBACK_ENABLED !== 'false';
    const { isEnabled } = useFeatureFlag({
        key: 'feedback-widget',
        enabled: isInBuild && hasSession
    });
    return isInBuild && isEnabled;
}
