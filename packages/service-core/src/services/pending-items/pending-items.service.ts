import { createLogger } from '@repo/logger';
import type { PendingItem, PendingItemSeverity, PendingItemsResponse } from '@repo/schemas';
import type { Actor } from '../../types';
import type { PendingItemsLogger, PendingSource } from './pending-source';

/** Per-source time budget, in milliseconds (HOS-2756 section 6.2.3). */
export const PENDING_SOURCE_TIMEOUT_MS = 1500;

const SEVERITY_RANK: Readonly<Record<PendingItemSeverity, number>> = {
    critical: 0,
    warning: 1,
    info: 2
};

/** Marker thrown when a source exceeds its time budget. */
class PendingSourceTimeoutError extends Error {
    constructor(timeoutMs: number) {
        super(`Pending source timed out after ${timeoutMs}ms`);
        this.name = 'PendingSourceTimeoutError';
    }
}

type SourceOutcome =
    | {
          readonly status: 'ok';
          readonly index: number;
          readonly count: number;
          readonly href?: string;
      }
    | { readonly status: 'failed'; readonly index: number };

/**
 * Aggregates everything waiting on the signed-in user (HOS-2756).
 *
 * Runs every applicable source in parallel, each with its own timeout, drops the
 * zero counts and orders the rest by severity (critical, warning, info) and then
 * by registry order. A source that throws or times out is logged (naming its
 * `kind`) and excluded, and the response is flagged `partial`. The service never
 * throws because of a source.
 */
export class PendingItemsService {
    private readonly sources: readonly PendingSource[];
    private readonly logger: PendingItemsLogger;
    private readonly timeoutMs: number;

    /**
     * @param input.sources - The ordered registry of sources.
     * @param input.logger - Warning sink. Defaults to the `pending-items` logger.
     * @param input.timeoutMs - Per-source timeout. Defaults to 1500 ms.
     */
    constructor(input: {
        readonly sources: readonly PendingSource[];
        readonly logger?: PendingItemsLogger;
        readonly timeoutMs?: number;
    }) {
        this.sources = input.sources;
        this.logger = input.logger ?? createLogger('pending-items');
        this.timeoutMs = input.timeoutMs ?? PENDING_SOURCE_TIMEOUT_MS;
    }

    /**
     * Lists the pending items of one actor.
     *
     * @param input.actor - The signed-in actor.
     * @returns `{ total, items, partial }`; items have a positive count.
     */
    public async listForActor(input: { readonly actor: Actor }): Promise<PendingItemsResponse> {
        const { actor } = input;
        const applicable = this.sources
            .map((source, index) => ({ source, index }))
            .filter(({ source }) => this.safeAppliesTo({ source, actor }));

        const outcomes = await Promise.all(
            applicable.map(({ source, index }) => this.runSource({ source, index, actor }))
        );

        const items: PendingItem[] = outcomes
            .flatMap((outcome) => {
                if (outcome.status !== 'ok' || outcome.count <= 0) return [];
                const source = this.sources[outcome.index] as PendingSource;
                return [
                    {
                        index: outcome.index,
                        item: {
                            kind: source.kind,
                            count: outcome.count,
                            href: outcome.href ?? source.href,
                            severity: source.severity
                        } satisfies PendingItem
                    }
                ];
            })
            .sort(
                (a, b) =>
                    SEVERITY_RANK[a.item.severity] - SEVERITY_RANK[b.item.severity] ||
                    a.index - b.index
            )
            .map(({ item }) => item);

        return {
            total: items.reduce((sum, item) => sum + item.count, 0),
            items,
            partial: outcomes.some((outcome) => outcome.status === 'failed')
        };
    }

    /** `appliesTo` is pure, but a throwing one must not take the endpoint down. */
    private safeAppliesTo(input: {
        readonly source: PendingSource;
        readonly actor: Actor;
    }): boolean {
        try {
            return input.source.appliesTo({ actor: input.actor });
        } catch (error) {
            this.logFailure({ kind: input.source.kind, error });
            return false;
        }
    }

    private async runSource(input: {
        readonly source: PendingSource;
        readonly index: number;
        readonly actor: Actor;
    }): Promise<SourceOutcome> {
        const { source, index, actor } = input;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const timeout = new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                    () => reject(new PendingSourceTimeoutError(this.timeoutMs)),
                    this.timeoutMs
                );
            });
            const result = await Promise.race([source.count({ actor }), timeout]);
            return { status: 'ok', index, ...result };
        } catch (error) {
            this.logFailure({ kind: source.kind, error });
            return { status: 'failed', index };
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    private logFailure(input: { readonly kind: string; readonly error: unknown }): void {
        this.logger.warn(
            {
                kind: input.kind,
                error: input.error instanceof Error ? input.error.message : String(input.error)
            },
            `Pending source failed: ${input.kind}`
        );
    }
}
