/**
 * @file ModerationDecisionButtons.tsx
 * @description The two verdicts a moderator may record (HOS-376 T-055).
 *
 * Two buttons and a reason field, and there is no third button on purpose:
 * `PENDING` is the state a row ARRIVES in, never a verdict anyone applies.
 * Offering it would let an item be parked back in the queue with no record of
 * who moved it or why — which is the one thing the moderation columns exist to
 * prevent, and which the API rejects outright.
 *
 * A rejection needs a reason (HOS-4148): without one, the field shows its error
 * and nothing is sent. An approval carries it only when it says something. An
 * empty string is not a reason: stored and shown to the author, it reads as one
 * that was given and lost.
 */

import { ModerationReasonInput } from '@/components/moderation/ModerationReasonInput';
import { Button } from '@/components/ui/button';
import type { ModerationDecision } from '@/hooks/use-host-trade-moderation';
import { useModerationReason } from '@/hooks/use-moderation-reason';
import { useTranslations } from '@/hooks/use-translations';

interface ModerationDecisionButtonsProps {
    /** Whether this row already carries the verdict. */
    readonly currentState: string;
    readonly submitting: boolean;
    readonly onDecide: (input: { decision: ModerationDecision; reason?: string }) => void;
}

/**
 * Renders the approve/reject controls for one moderation row.
 *
 * @param props - The row's current state, whether a decision is in flight, and
 * the callback that records one.
 * @returns The controls element.
 */
export function ModerationDecisionButtons({
    currentState,
    submitting,
    onDecide
}: ModerationDecisionButtonsProps) {
    const { t } = useTranslations();
    const reasonField = useModerationReason({ resetKey: currentState });

    function handleDecision(decision: ModerationDecision) {
        const input = reasonField.decide(decision);
        if (input) onDecide(input);
    }

    return (
        <div className="flex flex-col gap-2 md:flex-row md:items-start">
            <ModerationReasonInput
                disabled={submitting}
                field={reasonField}
                label={t('host-trades.moderation.actions.reasonLabel')}
                placeholder={t('host-trades.moderation.actions.reasonPlaceholder')}
            />
            <div className="flex gap-2">
                <Button
                    disabled={submitting || currentState === 'APPROVED'}
                    onClick={() => handleDecision('APPROVED')}
                    size="sm"
                    variant="default"
                >
                    {t('host-trades.moderation.actions.approve')}
                </Button>
                <Button
                    disabled={submitting || currentState === 'REJECTED'}
                    onClick={() => handleDecision('REJECTED')}
                    size="sm"
                    variant="destructive"
                >
                    {t('host-trades.moderation.actions.reject')}
                </Button>
            </div>
        </div>
    );
}
