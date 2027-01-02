/**
 * @file use-moderation-reason.ts
 * @description The reason of a moderation decision: optional to approve, required to
 * reject (AC-F2-1.3).
 */

import { useId, useRef, useState } from 'react';

/** The two verdicts of a moderator. */
export type ModerationVerdict = 'APPROVED' | 'REJECTED';

/** A decision ready to send: the reason is trimmed, and absent when it is empty. */
export interface ModerationVerdictInput {
    readonly decision: ModerationVerdict;
    readonly reason: string | undefined;
}

/**
 * Holds the reason a moderator types and refuses to reject without one.
 *
 * `decide` returns the decision to send, or `null` when it is a rejection with an empty
 * reason: then the field shows its error and takes the focus, and nothing must be sent.
 *
 * Pass the item's current moderation state as `resetKey`: when a decision lands and the
 * state changes, the typed reason is cleared, so the reason of a rejection is not sent
 * again with a later approval of the same item.
 *
 * @typeParam TField - The element the reason is typed in.
 * @param input - Optional. `resetKey` clears the field whenever its value changes.
 * @returns The state of the field and `decide`.
 */
export function useModerationReason<
    TField extends HTMLInputElement | HTMLTextAreaElement = HTMLInputElement
>(input: { readonly resetKey?: string } = {}) {
    const { resetKey } = input;
    const fieldRef = useRef<TField>(null);
    const errorId = useId();
    const [reason, setReason] = useState('');
    const [isMissing, setIsMissing] = useState(false);
    const [seenResetKey, setSeenResetKey] = useState(resetKey);

    if (seenResetKey !== resetKey) {
        // Adjusting state while rendering (React's documented pattern): no effect, no
        // stale frame with the old text.
        setSeenResetKey(resetKey);
        setReason('');
        setIsMissing(false);
    }

    function changeReason(value: string): void {
        setReason(value);
        setIsMissing(false);
    }

    function decide(decision: ModerationVerdict): ModerationVerdictInput | null {
        const trimmed = reason.trim();
        const missing = decision === 'REJECTED' && trimmed === '';
        setIsMissing(missing);
        if (missing) {
            fieldRef.current?.focus();
            return null;
        }
        return { decision, reason: trimmed === '' ? undefined : trimmed };
    }

    return { fieldRef, errorId, reason, changeReason, isMissing, decide };
}
