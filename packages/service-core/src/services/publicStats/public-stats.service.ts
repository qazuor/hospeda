/**
 * @file public-stats.service.ts
 * @description Public sales stats service (HOS-3217 §6.6): writes the daily
 * snapshot, and serves it filtered by the admin config to the public endpoint,
 * the admin latest read and the admin preview. The visibility policy is the pure
 * {@link applyPublicStatsPolicy}; this class only does I/O around it.
 */

import {
    PlatformSettingsModel,
    PublicStatsSnapshotModel,
    type PublicStatsSnapshotRecord
} from '@repo/db';
import {
    DEFAULT_PUBLIC_STATS_CONFIG,
    PermissionEnum,
    PUBLIC_STATS_SNAPSHOT_RETENTION_DAYS,
    type PublicStatsConfigValue,
    PublicStatsConfigValueSchema,
    type PublicStatsLatestResponse,
    type PublicStatsPublicResponse,
    type PublicStatsRange,
    PublicStatsRangeSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { z } from 'zod';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { PlatformSettingsService } from '../platformSettings/platform-settings.service.js';
import { applyPublicStatsPolicy } from './public-stats-policy.js';
import type { PublicStatsDbPort, PublicStatsUmamiPort } from './public-stats-ports.js';
import { addDays } from './public-stats-ranges.js';
import {
    composePublicStatsSnapshot,
    type PublicStatsComposerLogger,
    PublicStatsSnapshotError
} from './public-stats-snapshot-composer.js';

/** Result of {@link PublicStatsService.generateSnapshot}. */
export interface GenerateSnapshotResult {
    /** The day the snapshot covers. */
    readonly snapshotDate: string;
    /** Rows composed (written unless `dryRun`). */
    readonly rowsComposed: number;
    /** Rows actually written. */
    readonly rowsWritten: number;
    /** Old rows purged after the write. */
    readonly rowsPurged: number;
    /** Scopes that published pageviews only (unreliable path filter). */
    readonly degradedScopes: readonly string[];
}

/**
 * Maps a stored snapshot row set to the raw latest response.
 *
 * @param input.rows - The rows of one range's latest snapshot date
 */
export function rowsToLatestResponse({
    rows
}: {
    readonly rows: readonly PublicStatsSnapshotRecord[];
}): PublicStatsLatestResponse {
    const first = rows[0];
    if (first === undefined) return { snapshotDate: null, scopes: {} };
    const scopes: PublicStatsLatestResponse['scopes'] = {};
    for (const row of rows) scopes[row.scope] = row.metrics;
    const newest = rows.reduce(
        (acc, r) => (r.generatedAt > acc ? r.generatedAt : acc),
        first.generatedAt
    );
    return {
        snapshotDate: first.snapshotDate,
        generatedAt: newest.toISOString(),
        range: { key: first.rangeKey, from: first.rangeFrom, to: first.rangeTo },
        trackingModeHistory: first.trackingModeHistory,
        scopes
    };
}

/**
 * Service of the public sales stats page.
 */
export class PublicStatsService extends BaseService {
    static readonly ENTITY_NAME = 'public_stats';

    private readonly snapshots: PublicStatsSnapshotModel;
    private readonly settingsModel: PlatformSettingsModel;
    private readonly settingsService: PlatformSettingsService;

    constructor(
        config: ServiceConfig,
        deps: {
            readonly snapshots?: PublicStatsSnapshotModel;
            readonly settingsModel?: PlatformSettingsModel;
            readonly settingsService?: PlatformSettingsService;
        } = {}
    ) {
        super(config, PublicStatsService.ENTITY_NAME);
        this.snapshots = deps.snapshots ?? new PublicStatsSnapshotModel();
        this.settingsModel = deps.settingsModel ?? new PlatformSettingsModel();
        this.settingsService = deps.settingsService ?? new PlatformSettingsService(config);
    }

    /**
     * The stored visibility config. An absent or invalid row hides everything
     * (fail closed); a read error propagates so the route answers 500.
     */
    async getConfig(): Promise<PublicStatsConfigValue> {
        const row = await this.settingsModel.findByKey('analytics.publicStats');
        if (!row) return DEFAULT_PUBLIC_STATS_CONFIG;
        const parsed = PublicStatsConfigValueSchema.safeParse(row.value);
        if (!parsed.success) {
            this.logger.warn(
                { issues: parsed.error.issues },
                'Stored analytics.publicStats value failed schema validation, nothing is published'
            );
            return DEFAULT_PUBLIC_STATS_CONFIG;
        }
        return parsed.data;
    }

    /** Raw latest snapshot of a range, no permission gate (internal use). */
    async readLatestRaw({
        range
    }: {
        readonly range: PublicStatsRange;
    }): Promise<PublicStatsLatestResponse> {
        const rows = await this.snapshots.findLatestByRange({ range });
        return rowsToLatestResponse({ rows });
    }

    /**
     * The public view of a range: the latest snapshot, filtered and rounded with
     * the CURRENT config. No actor: the public endpoint calls it.
     *
     * @param input.range - Preset range
     */
    async getPublicView({
        range
    }: {
        readonly range: PublicStatsRange;
    }): Promise<PublicStatsPublicResponse> {
        const [snapshot, config] = await Promise.all([
            this.readLatestRaw({ range }),
            this.getConfig()
        ]);
        return applyPublicStatsPolicy({ snapshot, config });
    }

    /**
     * Admin read of the raw (exact) latest snapshot of a range.
     * Requires `ANALYTICS_TRACKING_MODE_MANAGE`.
     */
    async getLatest(
        input: { actor: Actor; range: PublicStatsRange },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PublicStatsLatestResponse>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getLatest',
            input,
            schema: z.object({ range: PublicStatsRangeSchema }),
            ctx,
            execute: async (data, actor) => {
                this.assertPermission(actor);
                return this.readLatestRaw({ range: data.range });
            }
        });
    }

    /**
     * Admin preview: what the public endpoint would answer with `config`, without
     * saving it. The SAME policy function the public read uses.
     * Requires `ANALYTICS_TRACKING_MODE_MANAGE`.
     */
    async preview(
        input: { actor: Actor; config: PublicStatsConfigValue; range: PublicStatsRange },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PublicStatsPublicResponse>> {
        return this.runWithLoggingAndValidation({
            methodName: 'preview',
            input,
            schema: z.object({
                config: PublicStatsConfigValueSchema,
                range: PublicStatsRangeSchema
            }),
            ctx,
            execute: async (data, actor) => {
                this.assertPermission(actor);
                const snapshot = await this.readLatestRaw({ range: data.range });
                return applyPublicStatsPolicy({ snapshot, config: data.config });
            }
        });
    }

    /**
     * Composes and stores the day's 28 rows, all or nothing, then purges rows
     * older than the retention. With `dryRun` nothing is written or purged.
     * A Umami failure throws `PublicStatsSnapshotError` BEFORE any write, so the
     * previous snapshot stays in force (D-2).
     *
     * @param input.now - Instant of the run
     * @param input.umami - Umami port
     * @param input.db - DB metrics port
     * @param input.dryRun - Compute without writing
     */
    async generateSnapshot(input: {
        readonly now: Date;
        readonly umami: PublicStatsUmamiPort;
        readonly db: PublicStatsDbPort;
        readonly dryRun?: boolean;
        /** Cancellation of the run: when aborted before the write, nothing is written. */
        readonly signal?: AbortSignal;
    }): Promise<GenerateSnapshotResult> {
        const trackingMode = await this.settingsService.getTrackingModeState();
        const previous = await this.snapshots.findLatestRow();
        const logger: PublicStatsComposerLogger = {
            warn: (data, message) => this.logger.warn(data, message)
        };
        const composed = await composePublicStatsSnapshot({
            now: input.now,
            umami: input.umami,
            db: input.db,
            trackingMode,
            previousHistory: previous?.trackingModeHistory ?? [],
            logger
        });
        if (input.dryRun === true) {
            return {
                snapshotDate: composed.snapshotDate,
                rowsComposed: composed.rows.length,
                rowsWritten: 0,
                rowsPurged: 0,
                degradedScopes: composed.degradedScopes
            };
        }
        // The runner aborts a run that outlived its budget; its result is already
        // abandoned, so a late write must not land over a newer run's snapshot.
        if (input.signal?.aborted === true) {
            throw new PublicStatsSnapshotError('Snapshot run aborted before the write');
        }
        const written = await this.snapshots.upsertDay({
            rows: composed.rows.map((row) => ({
                snapshotDate: row.snapshotDate,
                scope: row.scope,
                rangeKey: row.range.key,
                rangeFrom: row.range.from,
                rangeTo: row.range.to,
                trackingMode: row.trackingMode,
                trackingModeSince: row.trackingModeSince ? new Date(row.trackingModeSince) : null,
                trackingModeHistory: row.trackingModeHistory,
                metrics: row.metrics
            }))
        });
        const today = getLocalDateString({ instant: input.now });
        const purged = await this.snapshots.purgeBefore({
            beforeDate: addDays({ date: today, days: -PUBLIC_STATS_SNAPSHOT_RETENTION_DAYS })
        });
        return {
            snapshotDate: composed.snapshotDate,
            rowsComposed: composed.rows.length,
            rowsWritten: written,
            rowsPurged: purged,
            degradedScopes: composed.degradedScopes
        };
    }

    private assertPermission(actor: Actor): void {
        if (!actor.permissions.includes(PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                `Permission denied: ${PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE} required`
            );
        }
    }
}
