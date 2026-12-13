/**
 * Parser for the Cloudinary Admin API `usage` response (HOS-2952).
 *
 * The SDK types the response as `any`, and the shape differs by plan: credit-based
 * plans (Free, Plus, Advanced) carry a `credits` block with `usage`, `limit` and
 * `used_percent`; legacy per-metric plans do not. Only the credit model is supported,
 * because it is the one that decides when the account hits its cap. Anything else is
 * reported as an error instead of being read as "0 % used", which would silence the
 * very alert this feeds.
 *
 * @module media/server/cloudinary-usage
 */

import type { MediaUsageReport } from './types.js';

/**
 * Error thrown when the `usage` response cannot be read as a credit report.
 */
export class UnreadableUsageReportError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'UnreadableUsageReportError';
    }
}

/** Narrows an unknown value to a finite number. */
function asFiniteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Narrows an unknown value to a non-empty string. */
function asNonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

/**
 * Parses a raw Cloudinary `usage` response into a {@link MediaUsageReport}.
 *
 * `used_percent` is taken from the provider when present and computed from
 * `usage / limit` otherwise.
 *
 * @param input.raw - The value resolved by `cloudinary.api.usage()`.
 * @returns The normalised credit report.
 * @throws {UnreadableUsageReportError} When the response has no usable credit figures.
 */
export function parseCloudinaryUsage({ raw }: { readonly raw: unknown }): MediaUsageReport {
    if (typeof raw !== 'object' || raw === null) {
        throw new UnreadableUsageReportError('Cloudinary usage response is not an object');
    }
    const body = raw as Record<string, unknown>;
    const credits = body.credits;
    if (typeof credits !== 'object' || credits === null) {
        throw new UnreadableUsageReportError(
            'Cloudinary usage response has no credits block (non credit-based plan?)'
        );
    }
    const creditBlock = credits as Record<string, unknown>;
    const creditsUsed = asFiniteNumber(creditBlock.usage);
    const creditsLimit = asFiniteNumber(creditBlock.limit);
    if (creditsUsed === null || creditsLimit === null || creditsLimit <= 0) {
        throw new UnreadableUsageReportError(
            'Cloudinary usage response has no numeric credits.usage / credits.limit'
        );
    }
    const usedPercent =
        asFiniteNumber(creditBlock.used_percent) ?? (creditsUsed / creditsLimit) * 100;

    return {
        creditsUsed,
        creditsLimit,
        usedPercent,
        plan: asNonEmptyString(body.plan),
        providerUpdatedAt: asNonEmptyString(body.last_updated)
    };
}
