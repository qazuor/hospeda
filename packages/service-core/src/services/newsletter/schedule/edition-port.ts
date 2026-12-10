import { NewsletterScheduleTickModel } from '@repo/db';
import type { PlannedCampaign, ResolveRunInput } from './schedule-run.types.js';

/** Pin the edition window; look up acknowledgements only for the current candidate IDs. */
export function bindEditionPort({
    schedule,
    locale,
    slotAt,
    port
}: Readonly<
    Pick<ResolveRunInput, 'schedule' | 'slotAt' | 'port'> & Pick<PlannedCampaign, 'locale'>
>): ResolveRunInput['port'] {
    const whatsNewEdition = schedule.activatedAt
        ? { activatedAt: schedule.activatedAt, slotAt }
        : undefined;
    return {
        async fetchCandidates(input) {
            if (input.block.entityType !== 'WHATS_NEW') return port.fetchCandidates(input);
            if (!whatsNewEdition) return [];
            // Apply the cap after deduplication so older unsent entries stay eligible.
            const candidateIds = await port.fetchCandidates({
                ...input,
                whatsNewEdition,
                limit: Number.MAX_SAFE_INTEGER
            });
            if (candidateIds.length === 0) return [];
            const sentIds = new Set(
                await new NewsletterScheduleTickModel().findAcknowledgedWhatsNewIds({
                    scheduleId: schedule.id,
                    locale,
                    candidateIds
                })
            );
            return candidateIds.filter((id) => !sentIds.has(id)).slice(0, input.limit);
        },
        revalidate: (input) =>
            input.block.entityType === 'WHATS_NEW'
                ? port.revalidate({ ...input, whatsNewEdition })
                : port.revalidate(input),
        loadCards: (input) => port.loadCards(input)
    };
}
