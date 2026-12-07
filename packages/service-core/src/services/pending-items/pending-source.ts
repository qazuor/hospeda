import type { PendingItemKind, PendingItemSeverity } from '@repo/schemas';
import type { Actor } from '../../types';

/**
 * One source of pending items (HOS-2756).
 *
 * A source answers one question for the signed-in user: "how many things of my
 * kind are waiting on you?". Sources are registered in `sources/index.ts`;
 * adding one is a new file plus one line there.
 *
 * Eligibility is decided by permissions and ownership only, never by role.
 */
export interface PendingSource {
    /** The kind this source reports. Exactly one source per non-planned kind. */
    readonly kind: PendingItemKind;
    /**
     * Cheap eligibility check from the actor alone (permissions, session). No I/O.
     * Facts that need a query (owning an accommodation, a plan entitlement) are
     * resolved inside {@link PendingSource.count}, which then answers 0.
     */
    appliesTo(input: { readonly actor: Actor }): boolean;
    /**
     * The number of things waiting (0 = nothing pending). Must not throw for
     * "no data"; a throw is a source failure and makes the response partial.
     */
    count(input: {
        readonly actor: Actor;
    }): Promise<{ readonly count: number; readonly href?: string }>;
    /** Locale-less path the item links to. */
    readonly href: string;
    /** How loudly the item is presented. */
    readonly severity: PendingItemSeverity;
}

/** Minimal logger the pending-items service needs. */
export interface PendingItemsLogger {
    warn(value: unknown, label?: string): void;
}
