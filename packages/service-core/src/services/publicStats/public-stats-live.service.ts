/**
 * @file public-stats-live.service.ts
 * @description Live reads of the detailed stats mode (HOS-3217 F2 T-17).
 *
 * Runs {@link composePublicStatsDetail} on request behind three protections for
 * the Umami instance: an in-process cache of {@link PUBLIC_STATS_LIVE_CACHE_TTL_MS}
 * keyed `(scope, from, to)` (the answer is the same for any valid token, so the
 * caller validates the token FIRST and this class never sees it), in-flight
 * de-duplication of identical queries, and a semaphore on concurrent computations.
 * It is per process and never an edge cache; failures are not cached.
 */

import type { PublicStatsSnapshotModel } from '@repo/db';
import {
    type PublicStatsDetailResponse,
    type PublicStatsScope,
    ServiceErrorCode
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { ServiceError } from '../../types';
import type { PlatformSettingsService } from '../platformSettings/platform-settings.service.js';
import {
    composePublicStatsDetail,
    type PublicStatsDetailDbPort,
    PublicStatsDetailUnavailableError
} from './public-stats-detail.js';
import type { PublicStatsUmamiPort } from './public-stats-ports.js';
import { extendTrackingHistory } from './public-stats-snapshot-composer.js';

/** How long an answer is reused, in ms. */
export const PUBLIC_STATS_LIVE_CACHE_TTL_MS = 60_000;
/** Computations allowed at once. */
export const PUBLIC_STATS_LIVE_MAX_CONCURRENT = 2;
/** Computations allowed to WAIT for a slot; past that a query is refused (503). */
export const PUBLIC_STATS_LIVE_MAX_QUEUE = 10;
/** Most cached answers kept. */
export const PUBLIC_STATS_LIVE_MAX_ENTRIES = 100;

/** Dependencies of {@link PublicStatsLiveService}. */
export interface PublicStatsLiveServiceDeps {
    /** Umami port, or null when Umami is not configured (every query is a 503). */
    readonly umami: PublicStatsUmamiPort | null;
    /** DB reads. */
    readonly db: PublicStatsDetailDbPort;
    /** Snapshot model, for the carried tracking-mode history. */
    readonly snapshots: Pick<PublicStatsSnapshotModel, 'findLatestRow'>;
    /** Settings service, for the mode in force. */
    readonly settings: Pick<PlatformSettingsService, 'getTrackingModeState'>;
    /** Logger. */
    readonly logger: {
        warn(data: Record<string, unknown>, message: string): void;
        error(data: Record<string, unknown>, message: string): void;
    };
    /** Clock; injectable for tests. */
    readonly clock?: () => Date;
}

interface CacheEntry {
    readonly expiresAt: number;
    readonly value: PublicStatsDetailResponse;
}

/**
 * Live detailed stats, cached and bounded.
 */
export class PublicStatsLiveService {
    private readonly cache = new Map<string, CacheEntry>();
    private readonly inflight = new Map<string, Promise<PublicStatsDetailResponse>>();
    private readonly waiting: Array<() => void> = [];
    private running = 0;
    private warnedUnconfigured = false;
    private readonly clock: () => Date;

    constructor(private readonly deps: PublicStatsLiveServiceDeps) {
        this.clock = deps.clock ?? (() => new Date());
    }

    /**
     * Answers a live query. The caller MUST have validated the access token.
     *
     * @param input.scope - `all` or a vertical
     * @param input.from - First day (market time)
     * @param input.to - Last day (market time), not after today
     * @throws {ServiceError} `VALIDATION_ERROR` for a future `to`; `SERVICE_UNAVAILABLE`
     * when Umami is not configured or cannot answer
     */
    async getDetail({
        scope,
        from,
        to
    }: {
        readonly scope: PublicStatsScope;
        readonly from: string;
        readonly to: string;
    }): Promise<PublicStatsDetailResponse> {
        const now = this.clock();
        if (to > getLocalDateString({ instant: now })) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'The range cannot end in the future'
            );
        }
        const umami = this.deps.umami;
        if (umami === null) {
            // Once per process: a misconfiguration does not need a log line per request.
            if (!this.warnedUnconfigured) {
                this.warnedUnconfigured = true;
                this.deps.logger.error({}, 'Umami is not configured: detailed stats unavailable');
            }
            throw new ServiceError(
                ServiceErrorCode.SERVICE_UNAVAILABLE,
                'Statistics are temporarily unavailable'
            );
        }
        const key = `${scope}|${from}|${to}`;
        const hit = this.cache.get(key);
        if (hit && hit.expiresAt > now.getTime()) return hit.value;
        const pending = this.inflight.get(key);
        if (pending) return pending;

        const run = this.compute({ scope, from, to, umami, now })
            .then((value) => {
                this.remember({ key, value, now });
                return value;
            })
            .finally(() => this.inflight.delete(key));
        this.inflight.set(key, run);
        return run;
    }

    private remember({
        key,
        value,
        now
    }: {
        readonly key: string;
        readonly value: PublicStatsDetailResponse;
        readonly now: Date;
    }): void {
        this.cache.set(key, { value, expiresAt: now.getTime() + PUBLIC_STATS_LIVE_CACHE_TTL_MS });
        if (this.cache.size > PUBLIC_STATS_LIVE_MAX_ENTRIES) {
            for (const [k, entry] of this.cache) {
                if (
                    entry.expiresAt <= now.getTime() ||
                    this.cache.size > PUBLIC_STATS_LIVE_MAX_ENTRIES
                ) {
                    this.cache.delete(k);
                }
                if (this.cache.size <= PUBLIC_STATS_LIVE_MAX_ENTRIES) break;
            }
        }
    }

    private async compute({
        scope,
        from,
        to,
        umami,
        now
    }: {
        readonly scope: PublicStatsScope;
        readonly from: string;
        readonly to: string;
        readonly umami: PublicStatsUmamiPort;
        readonly now: Date;
    }): Promise<PublicStatsDetailResponse> {
        await this.acquire();
        try {
            const [mode, previous] = await Promise.all([
                this.deps.settings.getTrackingModeState(),
                this.deps.snapshots.findLatestRow()
            ]);
            return await composePublicStatsDetail({
                scope,
                window: { from, to },
                now,
                umami,
                db: this.deps.db,
                trackingModeHistory: extendTrackingHistory({
                    previous: previous?.trackingModeHistory ?? [],
                    current: mode
                }),
                logger: this.deps.logger
            });
        } catch (error) {
            if (error instanceof PublicStatsDetailUnavailableError) {
                this.deps.logger.error(
                    {
                        scope,
                        reason: error.cause instanceof Error ? error.cause.message : 'unknown'
                    },
                    'Umami could not answer a detailed stats query'
                );
                throw new ServiceError(ServiceErrorCode.SERVICE_UNAVAILABLE, error.message);
            }
            throw error;
        } finally {
            this.release();
        }
    }

    private async acquire(): Promise<void> {
        if (this.running < PUBLIC_STATS_LIVE_MAX_CONCURRENT) {
            this.running += 1;
            return;
        }
        if (this.waiting.length >= PUBLIC_STATS_LIVE_MAX_QUEUE) {
            // Better a quick 503 than an unbounded pile of requests queued on Umami.
            throw new ServiceError(
                ServiceErrorCode.SERVICE_UNAVAILABLE,
                'Statistics are temporarily unavailable'
            );
        }
        await new Promise<void>((resolve) => this.waiting.push(resolve));
    }

    private release(): void {
        const next = this.waiting.shift();
        if (next) next();
        else this.running -= 1;
    }
}
