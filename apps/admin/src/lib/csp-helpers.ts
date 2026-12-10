/**
 * CSP (Content Security Policy) helper functions.
 * Extracted from middleware for testability.
 */

import { buildSentryReportUri } from '@repo/utils';

export { buildSentryReportUri };

/**
 * Derives a CSP source (scheme + host[:port]) from a full URL.
 *
 * @param params.url - Any absolute URL (env-provided).
 * @returns The origin, or `null` when the URL is unset, malformed, or not
 *   http/https (so a bad value can never inject an arbitrary CSP source).
 */
export function resolveHttpOrigin({ url }: { url?: string }): string | null {
    if (!url) return null;
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.origin;
    } catch {
        return null;
    }
}

/**
 * Derives the CSP source (scheme + host[:port]) of the self-hosted Umami
 * tracker from its script URL.
 *
 * @param params.scriptUrl - Full tracker script URL (`VITE_UMAMI_SCRIPT_URL`).
 * @returns The origin, or `null` when the URL is unset, malformed, or not
 *   http/https (so a bad value can never inject an arbitrary CSP source).
 */
export function resolveUmamiOrigin({ scriptUrl }: { scriptUrl?: string }): string | null {
    return resolveHttpOrigin({ url: scriptUrl });
}

/**
 * Builds the complete CSP directive string for the admin app.
 * Uses nonce-based script integrity with strict-dynamic fallback chain.
 *
 * NOTE: In Phase 1 (Report-Only), the nonce is generated but NOT propagated to
 * SSR-injected script tags (requires TanStack Start >= 1.132.0 + Vite 7).
 * Scripts will trigger CSP violation reports but won't be blocked.
 * Phase 2 (enforcement) is blocked until Vite 7 migration.
 *
 * @param nonce - Cryptographically random nonce for this request
 * @param sentryDsn - Sentry DSN for CSP violation reporting. Pass empty string to disable reporting.
 * @param cspReportUri - Optional override for the CSP `report-uri` target,
 *   pointing at a DEDICATED Sentry project (`hospeda-csp`) used ONLY for
 *   browser-emitted CSP violation reports, kept separate from the admin's own
 *   error-tracking project so violation noise never pollutes the app's issue
 *   stream. When omitted/empty, falls back to the report endpoint derived
 *   from `sentryDsn` (previous behavior) — CSP enforcement is unaffected
 *   either way.
 * @param apiUrl - Base URL of the Hospeda API (`VITE_API_URL`). Its origin joins
 *   `connect-src`: the admin calls the API cross-origin on every screen, so
 *   without it every request emitted a violation report.
 * @param includeReportUri - Whether this response carries `report-uri` at all.
 *   The middleware passes `isCspReportSampled()` so only a fraction of
 *   responses report (Sentry quota). Defaults to `true`.
 */
export function buildCspDirectives({
    nonce,
    sentryDsn,
    cspReportUri,
    umamiScriptUrl,
    apiUrl,
    includeReportUri = true
}: {
    nonce: string;
    sentryDsn: string;
    cspReportUri?: string;
    umamiScriptUrl?: string;
    apiUrl?: string;
    includeReportUri?: boolean;
}): string {
    const sentryReportUri = includeReportUri
        ? cspReportUri || (sentryDsn ? buildSentryReportUri({ dsn: sentryDsn }) : null)
        : null;
    const umamiOrigin = resolveUmamiOrigin({ scriptUrl: umamiScriptUrl });
    const umamiSource = umamiOrigin ? ` ${umamiOrigin}` : '';
    const apiOrigin = resolveHttpOrigin({ url: apiUrl });
    const apiSource = apiOrigin ? ` ${apiOrigin}` : '';

    const directives = [
        "default-src 'self'",
        // 'self' allows the admin's own bundled scripts (Vite ships everything self-hosted —
        // no CDN script tags). 'nonce-{RANDOM}' for this request's inline scripts.
        // 'strict-dynamic' extends trust to scripts loaded by nonced scripts.
        // (HOS-1416: the 'unsafe-eval' allowance for MercadoPago's qzpay
        // antifraud script and the MercadoPago connect/frame directives were
        // removed along with the legacy billing surface.)
        // 'unsafe-inline' ignored by CSP2+ when nonce is present (serves as CSP1 fallback).
        // Previously included 'https:' as a CSP1 blanket fallback — removed because no
        // external script CDNs are actually used (Sentry is bundled via npm), and
        // 'strict-dynamic' already neutralized it in CSP2+ browsers.
        // HOS-2119: the self-hosted Umami origin serves the tracker script. Under
        // CSP3 'strict-dynamic' ignores host sources, so the injected tracker
        // tag also carries this request's nonce; the origin entry covers CSP2.
        `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'unsafe-inline'${umamiSource}`,
        // 'unsafe-inline' required for Sentry Replay (rrweb uses inline style attributes).
        // fonts.googleapis.com serves the Geologica/Roboto stylesheet linked from
        // __root.tsx, and fonts.gstatic.com the font files it references. Without
        // them each page load reported the stylesheet plus ~14 font files.
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        // Cloudinary (res.cloudinary.com) is the media CDN for Hospeda uploads (T-041 enabled
        // admin media rendering via getMediaUrl). blob: is required for AvatarUpload previews
        // using URL.createObjectURL. The explicit res.cloudinary.com entry enforces principle
        // of least privilege even though the current 'https:' blanket already covers it.
        // SPEC-097: explicit OpenStreetMap tile hosts for the admin location
        // picker (LocationPickerField). The blanket `https:` already covers
        // them, but the explicit entry future-proofs the directive when the
        // blanket gets removed.
        "img-src 'self' data: blob: https: https://res.cloudinary.com https://*.tile.openstreetmap.org https://*.openstreetmap.org",
        // The Umami tracker posts to `<origin>/api/...` (same origin as the script), so connect-src needs the origin.
        // The API origin (VITE_API_URL) is cross-origin from the admin. res.cloudinary.com
        // is fetched directly by the media upload/preview flows. Nominatim is the
        // geocoder behind CoordinatesField (nominatim-geocoding.ts).
        `connect-src 'self' https://*.sentry.io https://res.cloudinary.com https://nominatim.openstreetmap.org${apiSource}${umamiSource}`,
        "worker-src 'self' blob:",
        'child-src blob:',
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "media-src 'self'",
        'upgrade-insecure-requests',
        sentryReportUri ? `report-uri ${sentryReportUri}` : null
    ]
        .filter(Boolean)
        .join('; ');

    return directives;
}
