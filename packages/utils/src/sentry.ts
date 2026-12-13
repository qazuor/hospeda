/**
 * Sentry utility functions
 * @module utils/sentry
 */

/**
 * Builds a Sentry CSP report URI from a Sentry DSN.
 * Sentry accepts CSP violation reports at its security endpoint.
 *
 * @see https://docs.sentry.io/platforms/javascript/security-policy-reporting/
 *
 * DSN format: `https://{key}@{host}/{project_id}`
 * Report URI: `https://{host}/api/{project_id}/security/?sentry_key={key}`
 *
 * @param params - Object containing the Sentry DSN string
 * @param params.dsn - The Sentry DSN to parse
 * @returns The report URI string, or null if the DSN is invalid or missing required parts
 */
export function buildSentryReportUri({ dsn }: { dsn: string }): string | null {
    try {
        const url = new URL(dsn);
        const key = url.username;
        const projectId = url.pathname.replace(/\//g, '');
        const host = url.hostname;

        if (!key || !projectId || !host) {
            return null;
        }

        return `https://${host}/api/${projectId}/security/?sentry_key=${key}`;
    } catch {
        return null;
    }
}

/**
 * Fraction of HTML responses whose CSP header carries a `report-uri`.
 *
 * CSP violation reports count against the same org-wide Sentry error quota as
 * real errors, and per-key rate limits are not available on our Sentry plan.
 * In November 2026 CSP reports were 99.5% of the error volume and exhausted the
 * monthly quota, so real errors were dropped. Reporting from 1 in 10 responses
 * still surfaces a new violation within a few page loads while capping the
 * volume at a tenth of the traffic.
 */
export const CSP_REPORT_SAMPLE_RATE = 0.1 as const;

/**
 * Decides whether this response's CSP header carries the `report-uri`
 * directive. Only reporting is sampled: the policy itself is always sent, so
 * enforcement never changes.
 *
 * @param params - Optional overrides (inject both in tests)
 * @param params.rate - Sampling rate in [0, 1]; defaults to {@link CSP_REPORT_SAMPLE_RATE}
 * @param params.random - Random source in [0, 1); defaults to `Math.random`
 * @returns `true` when this response should carry the `report-uri`
 */
export function isCspReportSampled({
    rate = CSP_REPORT_SAMPLE_RATE,
    random = Math.random
}: {
    readonly rate?: number;
    readonly random?: () => number;
} = {}): boolean {
    return random() < rate;
}

/**
 * Anonymizes an email address for Sentry, keeping only the domain
 * (e.g. `"user@example.com"` -> `"***@example.com"`).
 *
 * Used before attaching a user's email to Sentry scope/context so PII never
 * leaves the app, while the domain remains available for triage (e.g.
 * spotting a spike of errors from one customer's email domain).
 *
 * Malformed addresses with more than one `@` (e.g. `"a@b@c.com"`) are
 * anonymized using the LAST `@`-delimited segment as the domain, matching
 * how mail clients / RFC 5321 treat the final `@` as the actual domain
 * separator.
 *
 * @param email - Email address to anonymize
 * @returns Anonymized email (e.g. `"***@example.com"`), or `"***"` if the
 *   address has no `@` at all
 */
export function anonymizeEmail(email: string): string {
    const lastAtIndex = email.lastIndexOf('@');
    if (lastAtIndex === -1) {
        return '***';
    }
    const domain = email.slice(lastAtIndex + 1);
    return domain ? `***@${domain}` : '***';
}
