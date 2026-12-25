import { SubscribeDestinationVerticalSchema, TrialStatusEnum } from '@repo/schemas';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { publishApi } from '@/lib/api/endpoints-protected';

type TrialVertical = z.infer<typeof SubscribeDestinationVerticalSchema>;

/** The verticals that have a Hospeda trial, derived from the schema rather than repeated here. */
function isTrialVertical(value: string): value is TrialVertical {
    return SubscribeDestinationVerticalSchema.safeParse(value).success;
}

/**
 * Whether the owner is inside a running trial in any of the verticals the pack covers (HOS-3206
 * AC-1): the screen then warns that the charge is immediate and that the pack is cancelled,
 * without refund, if the trial ends with no plan. Best effort: a failed read answers `false`
 * (no warning), and the server stays the authority on the cancellation itself.
 *
 * @param input.enabled - Read only when the screen is about to confirm a paid pack.
 * @param input.verticals - The pack's target vertical, or the verticals its product is for.
 * @returns True while a trial is running in one of them.
 */
export function useTrialPackWarning(input: {
    readonly enabled: boolean;
    readonly verticals: readonly string[];
}): boolean {
    const [inTrial, setInTrial] = useState(false);
    const key = input.verticals.join('|');
    useEffect(() => {
        if (!input.enabled) {
            setInTrial(false);
            return;
        }
        let alive = true;
        const relevant = key.split('|').filter(isTrialVertical);
        void Promise.all(
            relevant.map(async (vertical) => {
                try {
                    const result = await publishApi.trialSummary({ vertical });
                    return result.ok && result.data.status === TrialStatusEnum.TRIAL_ACTIVE;
                } catch {
                    return false;
                }
            })
        ).then((answers) => {
            if (alive) setInTrial(answers.some(Boolean));
        });
        return () => {
            alive = false;
        };
    }, [input.enabled, key]);
    return inTrial;
}
