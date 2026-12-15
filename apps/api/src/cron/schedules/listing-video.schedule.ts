/**
 * Schedule entry of the venue and experience own-video cleanup (HOS-3066). Kept in its own
 * module so `schedules.manifest.ts`, already over the file-size limit, only lists it.
 *
 * @module cron/schedules/listing-video.schedule
 */
import type { CronScheduleEntry } from '../schedules.manifest';

/** `listing-video-cleanup`: the venue and experience twin of `accommodation-video-cleanup`. */
export const LISTING_VIDEO_CLEANUP_SCHEDULE: CronScheduleEntry = {
    name: 'listing-video-cleanup',
    displayName: 'Limpieza de videos propios de locales y experiencias',
    category: 'system',
    schedule: '25 * * * *',
    description:
        'Remove deleted, failed and abandoned venue and experience videos from the media provider, retrying until it acknowledges.'
};
