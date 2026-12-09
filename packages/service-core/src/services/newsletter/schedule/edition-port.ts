import { getLastAcknowledgedSlotAt } from './dedup-history.js';
import type { PlannedCampaign, ResolveRunInput } from './schedule-run.types.js';

/** Pin candidate selection and dispatch revalidation to this locale's acknowledged slot. */
export async function bindEditionPort({
    schedule,
    locale,
    slotAt,
    port
}: Readonly<
    Pick<ResolveRunInput, 'schedule' | 'slotAt' | 'port'> & Pick<PlannedCampaign, 'locale'>
>): Promise<ResolveRunInput['port']> {
    const watermark =
        (await getLastAcknowledgedSlotAt({
            scheduleId: schedule.id,
            locale,
            beforeSlotAt: slotAt
        })) ?? schedule.activatedAt;
    const editionWindow = watermark ? { watermark, slotAt } : undefined;
    return {
        fetchCandidates: (input) => port.fetchCandidates({ ...input, editionWindow }),
        revalidate: (input) => port.revalidate({ ...input, editionWindow }),
        loadCards: (input) => port.loadCards(input)
    };
}
