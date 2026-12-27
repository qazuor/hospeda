/**
 * @file types.ts
 * @description Contract of the moderation queue. It knows no entity: whoever uses it says
 * how to draw a card, how to name it and how to send the decision.
 */

import type { ModerationVerdict } from '@/hooks/use-moderation-reason';

/** What the queue needs from a pending item. */
export interface ModerationQueueItem {
    readonly id: string;
}

/**
 * State of the queue. `error` is never `empty`: a failed read must not say that nothing is
 * pending (AC-F2-1.7).
 */
export type ModerationQueueStatus = 'loading' | 'error' | 'empty' | 'ready';

/** A decision over one item. `reason` is always present in a rejection. */
export interface ModerationDecisionInput<TItem extends ModerationQueueItem> {
    readonly item: TItem;
    readonly decision: ModerationVerdict;
    readonly reason: string | undefined;
}

/**
 * How a decision ended. `resolved`: saved. `conflict`: another person had resolved the item
 * and nothing changed. `failed`: not saved, and it can be tried again.
 */
export type ModerationOutcome = 'resolved' | 'conflict' | 'failed';

/** What the queue announces after a decision. */
export type ModerationNotice = ModerationVerdict | Exclude<ModerationOutcome, 'resolved'>;

/** Already translated texts that name what the queue holds. */
export interface ModerationQueueTexts {
    /** Title with the total: «12 fotos por revisar». */
    readonly heading: string;
    /** Title when nothing is pending: «No hay fotos por revisar». */
    readonly empty: string;
    /** «Foto aprobada». */
    readonly approved: string;
    /** «Foto rechazada». */
    readonly rejected: string;
    /** Title of the reject dialog: «Rechazar foto de {ficha}». */
    readonly rejectTitle: (itemLabel: string) => string;
}
