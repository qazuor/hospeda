/**
 * @file public-stats-live.ts
 * @description Process-wide {@link PublicStatsLiveService} of the detailed stats
 * mode (HOS-3217 F2). One instance on purpose: its in-memory cache, in-flight
 * de-duplication and semaphore only protect Umami if every request shares them.
 * Umami settings are read lazily; with any of the three missing the service is
 * built with no Umami port and every query answers 503.
 */

import { PublicStatsSnapshotModel } from '@repo/db';
import {
    createPublicStatsDetailDbPort,
    PlatformSettingsService,
    PublicStatsLiveService
} from '@repo/service-core';
import { env } from '../utils/env.js';
import { apiLogger } from '../utils/logger.js';
import { createUmamiSiteStatsClient } from './umami-site-stats-client.js';

let instance: PublicStatsLiveService | undefined;

/** The shared live service, created on first use. */
export function getPublicStatsLiveService(): PublicStatsLiveService {
    if (instance) return instance;
    const baseUrl = env.HOSPEDA_UMAMI_URL;
    const websiteId = env.HOSPEDA_UMAMI_WEBSITE_ID_WEB;
    const apiKey = env.HOSPEDA_UMAMI_API_KEY;
    instance = new PublicStatsLiveService({
        umami:
            baseUrl && websiteId && apiKey
                ? createUmamiSiteStatsClient({ baseUrl, websiteId, apiKey })
                : null,
        db: createPublicStatsDetailDbPort(),
        snapshots: new PublicStatsSnapshotModel(),
        settings: new PlatformSettingsService({ logger: apiLogger }),
        logger: apiLogger
    });
    return instance;
}

/** Test seam: forgets the shared instance. */
export function resetPublicStatsLiveServiceForTests(): void {
    instance = undefined;
}
