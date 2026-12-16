import { buildImageEndpointUrl, isAllowedRemoteHost } from '../media';
import { buildCanonicalUrl, buildSiteOrigin } from './canonical-url';

const ASSET_FIELDS = new Set(['image', 'logo', 'contentUrl', 'thumbnailUrl']);

/** Normalize a real media URL for both JSON-LD and image sitemaps. */
export function publicAssetUrl({
    value,
    siteUrl
}: {
    readonly value: string;
    readonly siteUrl: string;
}) {
    try {
        const origin = buildSiteOrigin({ siteUrl });
        const asset = new URL(value, origin);
        if (!['https:', 'http:'].includes(asset.protocol) || asset.username || asset.password) {
            return undefined;
        }
        // Use the existing image endpoint only for its approved public sources.
        if (asset.origin !== origin && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(asset.hostname)) {
            if (asset.protocol !== 'https:' || asset.port || !isAllowedRemoteHost(asset.href)) {
                return undefined;
            }
            asset.hash = '';
            const endpoint = new URL(
                buildImageEndpointUrl({ src: asset.href, width: 1200 }),
                origin
            );
            return `${buildCanonicalUrl({ path: endpoint.pathname, siteUrl })}${endpoint.search}`;
        }
        return `${buildCanonicalUrl({ path: asset.pathname, siteUrl })}${asset.search}`;
    } catch {
        return undefined;
    }
}

function cleanValue({
    value,
    siteUrl,
    isAsset = false
}: {
    readonly value: unknown;
    readonly siteUrl: string;
    readonly isAsset?: boolean;
}): unknown {
    if (typeof value === 'string') {
        if (!value.trim()) return undefined;
        return isAsset ? publicAssetUrl({ value: value.trim(), siteUrl }) : value;
    }
    if (Array.isArray(value)) {
        const items = value.map((item: unknown) => cleanValue({ value: item, siteUrl, isAsset }));
        const present = items.filter((item) => item !== undefined);
        return present.length ? present : undefined;
    }
    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([key, entry]) => [
                key,
                cleanValue({
                    value: entry,
                    siteUrl,
                    isAsset: ASSET_FIELDS.has(key) || (isAsset && key === 'url')
                })
            ])
        );
    }
    return value;
}

/**
 * Serializes JSON-LD without blank strings and escapes it for an HTML script element.
 *
 * @param input.data - JSON-LD node, including any nested arrays or objects.
 * @param input.siteUrl - Configured site URL used to resolve public media.
 * @returns Script-safe JSON with supported media URLs normalized to the site origin.
 */
export function serializeJsonLd({
    data,
    siteUrl
}: {
    readonly data: Record<string, unknown>;
    readonly siteUrl: string;
}): string {
    return JSON.stringify(cleanValue({ value: data, siteUrl }))
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026');
}
