import { z } from 'zod';
import { SAFE_EXTERNAL_URL_PROTOCOL } from './safe-external-url.schema.js';

/**
 * Allowlist for the video links an OWNER writes on a listing (HOS-3168).
 *
 * Owner decision (2026-12-19, D4): the `videos` an owner submits for an
 * accommodation, a venue or an experience accept ONLY links from YouTube,
 * Vimeo and Dailymotion. Videos the owner uploads through the platform's own
 * upload flow (HOS-2033 / HOS-3066) never travel through this field: they live
 * in the per-vertical video asset tables, are written by the dedicated
 * `/videos/uploads` routes, and are never registered by URL. So "our own
 * uploads" are accepted by construction and need no entry here.
 *
 * Hostnames are matched EXACTLY (never by suffix or substring), so decoys such
 * as `youtube.com.evil.com` or `https://youtube.com@evil.com/` are refused. The
 * per-provider path shapes mirror what the web renderer
 * (`apps/web/src/lib/video-embed.ts`) is able to embed; this is the one place
 * that decides what a write may contain.
 *
 * @module common/owner-video-url
 */

const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'youtube-nocookie.com',
    'www.youtube-nocookie.com'
]);
const YOUTUBE_SHORT_HOSTS: ReadonlySet<string> = new Set(['youtu.be', 'www.youtu.be']);
const VIMEO_HOSTS: ReadonlySet<string> = new Set(['vimeo.com', 'www.vimeo.com']);
const VIMEO_PLAYER_HOSTS: ReadonlySet<string> = new Set(['player.vimeo.com']);
const DAILYMOTION_HOSTS: ReadonlySet<string> = new Set(['dailymotion.com', 'www.dailymotion.com']);
const DAILYMOTION_SHORT_HOSTS: ReadonlySet<string> = new Set(['dai.ly', 'www.dai.ly']);

/** The providers an owner video link may point at. */
export const OWNER_VIDEO_PROVIDERS = ['youtube', 'vimeo', 'dailymotion'] as const;

/** One of {@link OWNER_VIDEO_PROVIDERS}. */
export type OwnerVideoProvider = (typeof OWNER_VIDEO_PROVIDERS)[number];

/** First non-empty path segment of a pathname, or `null`. */
const firstSegment = (pathname: string): string | null =>
    pathname.split('/').find((segment) => segment.length > 0) ?? null;

/**
 * Classify a video URL by provider.
 *
 * @param input - Object with the raw `url` string.
 * @returns The provider when the URL is an http(s) link to a recognised video
 *   page of YouTube, Vimeo or Dailymotion, otherwise `null`.
 */
export function resolveOwnerVideoProvider(input: {
    readonly url: string;
}): OwnerVideoProvider | null {
    let parsed: URL;
    try {
        parsed = new URL(input.url);
    } catch {
        return null;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    const { pathname } = parsed;

    if (YOUTUBE_SHORT_HOSTS.has(host)) {
        return firstSegment(pathname) ? 'youtube' : null;
    }
    if (YOUTUBE_HOSTS.has(host)) {
        const hasWatchId = pathname === '/watch' && Boolean(parsed.searchParams.get('v'));
        return hasWatchId || /^\/(?:embed|shorts)\/[^/]+/.test(pathname) ? 'youtube' : null;
    }
    if (VIMEO_PLAYER_HOSTS.has(host)) {
        return /^\/video\/\d+/.test(pathname) ? 'vimeo' : null;
    }
    if (VIMEO_HOSTS.has(host)) {
        return /^\/\d+/.test(pathname) ? 'vimeo' : null;
    }
    if (DAILYMOTION_SHORT_HOSTS.has(host)) {
        return firstSegment(pathname) ? 'dailymotion' : null;
    }
    if (DAILYMOTION_HOSTS.has(host)) {
        return /^\/(?:embed\/)?video\/[A-Za-z0-9]+/.test(pathname) ? 'dailymotion' : null;
    }
    return null;
}

/**
 * Whether `url` is a video link an owner may write (YouTube, Vimeo or
 * Dailymotion).
 *
 * @param input - Object with the raw `url` string.
 * @returns `true` when the link is on the allowlist.
 */
export function isAllowedOwnerVideoUrl(input: { readonly url: string }): boolean {
    return resolveOwnerVideoProvider(input) !== null;
}

/**
 * Zod validator for an owner-written video URL (HOS-3168).
 *
 * Two distinct failures, two keys: a string that is not an http(s) URL gets
 * `invalidMessage`; a well-formed http(s) URL outside YouTube / Vimeo /
 * Dailymotion gets `providerNotAllowed`.
 *
 * @param invalidMessage - i18n key for a malformed or non-http(s) URL.
 * @returns A string schema accepting only allowlisted provider links.
 */
export const ownerVideoUrl = (invalidMessage: string) =>
    z.string().superRefine((value, ctx) => {
        const wellFormed = z.url({ protocol: SAFE_EXTERNAL_URL_PROTOCOL }).safeParse(value).success;
        if (!wellFormed) {
            ctx.addIssue({ code: 'custom', message: invalidMessage });
            return;
        }
        if (!isAllowedOwnerVideoUrl({ url: value })) {
            ctx.addIssue({
                code: 'custom',
                message: 'zodError.common.media.video.url.providerNotAllowed'
            });
        }
    });
