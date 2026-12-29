/**
 * Sensitive-data redaction for logger output.
 *
 * Leaf module with no internal dependencies so it can be shared by the pretty
 * formatter, the NDJSON output path, and the structured log entry builder
 * without creating import cycles.
 *
 * @module logger/redact
 */

/**
 * Patterns and keys for sensitive data that should be redacted from logs
 * @internal
 */
const SENSITIVE_KEYS = new Set([
    // Authentication & Credentials
    'password',
    'passwd',
    'pwd',
    'secret',
    'token',
    'apikey',
    'api_key',
    'apiKey',
    'authorization',
    'auth',
    'bearer',
    'credential',
    'credentials',
    'private_key',
    'privateKey',
    'secret_key',
    'secretKey',
    'accessToken',
    'access_token',
    'refreshToken',
    'refresh_token',
    'idToken',
    'id_token',
    'sessionToken',
    'session_token',
    'optouttoken',
    'opt_out_token',
    'jwt',
    'cookie',
    'session',
    // Personal Identifiable Information (PII)
    'ssn',
    'socialSecurityNumber',
    'social_security_number',
    'dni',
    'cuil',
    'cuit',
    'passport',
    'driverLicense',
    'driver_license',
    // Financial Data
    'creditCard',
    'credit_card',
    'cardNumber',
    'card_number',
    'cvv',
    'cvc',
    'ccv',
    'pin',
    'bankAccount',
    'bank_account',
    'accountNumber',
    'account_number',
    'routingNumber',
    'routing_number',
    // Contact Information (PII)
    'phone',
    'phoneNumber',
    'phone_number',
    'mobile',
    'mobileNumber',
    'mobile_number',
    'cellphone',
    'email',
    'emailAddress',
    'email_address',
    // Location Data (PII)
    'address',
    'streetAddress',
    'street_address',
    'homeAddress',
    'home_address',
    'ipAddress',
    'ip_address',
    'ip',
    'geolocation',
    'coordinates',
    'lat',
    'lng',
    'latitude',
    'longitude'
]);

/**
 * Email addresses. The domain is matched as label(.label)+ where a label never contains a dot, so
 * the label class and the `.` separator never overlap (linear; the old `[A-Za-z0-9.-]+\.` form
 * backtracked polynomially on `a@a.a.a...`, CodeQL js/polynomial-redos).
 *
 * HOS-2728: the local part also takes `'` (valid, e.g. `anne'marie@…`, which survived as
 * `anne'[REDACTED]`), and the start is a lookbehind on the same class instead of `\b`, so a
 * leading `+`, `-` or `_` is redacted with the rest. Linear: a match can only start where a run
 * of local-part characters starts. Which leading apostrophes are quote delimiters to keep is
 * decided in {@link redactEmailMatch}, never in the pattern, so every non-empty local part still
 * matches (an apostrophe-only one included).
 * @internal
 */
const EMAIL_PATTERN =
    /(?<![A-Za-z0-9._%+'-])[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g;

/**
 * Replaces one email match (HOS-2728). Leading apostrophes are kept as quote delimiters
 * (`'anne@…'` stays `'[REDACTED]'`) unless the whole local part is apostrophes, which is then
 * redacted whole.
 *
 * @param match - What {@link EMAIL_PATTERN} matched
 * @returns The redacted text
 */
function redactEmailMatch(match: string): string {
    const local = match.slice(0, match.indexOf('@'));
    const quotes = local.length - local.replace(/^'+/, '').length;
    return quotes === local.length ? '[REDACTED]' : `${match.slice(0, quotes)}[REDACTED]`;
}

/**
 * Patterns for sensitive data values
 * @internal
 */
const SENSITIVE_PATTERNS = [
    // JWT tokens (header.payload.signature — base64url segments). The header
    // always starts with `eyJ` (base64url of `{"`), so anchor on that single
    // literal and match the remaining two segments as `.`-delimited base64url
    // runs. Two properties keep this off the ReDoS path:
    //   1. The `eyJ` literal appears ONCE. The earlier `eyJ...eyJ...` form
    //      repeated it next to a char class that also matches `e`/`y`/`J`,
    //      creating the ambiguity CodeQL flags as js/polynomial-redos.
    //   2. Each run is bounded {1,2048}. With the global flag, an adversarial
    //      input like `eyJ` repeated with no `.` separators would otherwise
    //      re-scan the full tail at every `eyJ` offset (O(n^2)); the bound caps
    //      each attempt to a constant, keeping total work linear in input size.
    //      2048 base64url chars/segment (~1.5 KB) exceeds any real JWT segment.
    /eyJ[a-zA-Z0-9_-]{1,2048}(?:\.[a-zA-Z0-9_-]{1,2048}){2}/g,
    // Bearer tokens
    /Bearer\s+[a-zA-Z0-9_-]+/gi,
    // Public stats personal access tokens (HOS-3217 F2): `hst_` + 43 base64url chars.
    /\bhst_[a-zA-Z0-9_-]{16,128}/g,
    // Credit card numbers (basic pattern - 13-19 digits with optional separators)
    /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{1,7}\b/g,
    // SSN pattern (US)
    /\b\d{3}[-]?\d{2}[-]?\d{4}\b/g,
    // Email addresses: see EMAIL_PATTERN.
    EMAIL_PATTERN,
    // Phone numbers (various formats)
    /\b(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)?\d{3}[-.\s]?\d{4}\b/g,
    // Argentine phone numbers
    /\b(?:\+?54[-.\s]?)?(?:9[-.\s]?)?(?:11|[2-9]\d{2,3})[-.\s]?\d{3,4}[-.\s]?\d{4}\b/g,
    // Argentine CUIT/CUIL (XX-XXXXXXXX-X)
    /\b\d{2}[-]?\d{8}[-]?\d{1}\b/g,
    // IPv4 addresses
    /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/g,
    // IPv6 addresses (simplified pattern)
    /\b(?:[a-fA-F0-9]{1,4}:){7}[a-fA-F0-9]{1,4}\b/g,
    // API keys (common formats with prefixes - require specific prefixes to avoid false positives)
    /\b(?:sk_|pk_|api_|key_)[a-zA-Z0-9]{20,}\b/g
];

/** Canonical UUID spans stay intact; fixed-width groups keep this linear. */
const UUID_SPAN =
    /(?<![0-9A-Fa-f-])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Fa-f-])/g;

function redactPatterns(text: string): string {
    let redacted = text;
    for (const pattern of SENSITIVE_PATTERNS) {
        // Reset lastIndex for global patterns
        pattern.lastIndex = 0;
        // The email replacement keeps leading quote delimiters (HOS-2728).
        redacted =
            pattern === EMAIL_PATTERN
                ? redacted.replace(pattern, redactEmailMatch)
                : redacted.replace(pattern, '[REDACTED]');
    }
    return redacted;
}

/**
 * Depth at which a nested container stops being walked and is replaced with
 * {@link DEPTH_LIMIT_MARKER}. HOS-4500: the redactor used to recurse without
 * any bound, so a very deep (or circular) payload — e.g. the Drizzle `SQL`
 * object the DB layer logs as `conversationOwnerScope` — overflowed the stack
 * and the thrown error escaped into the caller of the logger. Sensitive keys
 * at reachable depths are still masked; anything deeper is DROPPED (the whole
 * subtree is replaced by the marker), never emitted unmasked.
 */
const MAX_REDACT_DEPTH = 20;

/**
 * Marker for a value visited twice on one descent (a circular reference).
 * Same wording the size capper (`cap-data.ts`) and the pretty formatter use,
 * so all serialization layers speak the same shape.
 */
const CIRCULAR_MARKER = '[Circular]';

/**
 * Marker for a container nested deeper than {@link MAX_REDACT_DEPTH}.
 */
const DEPTH_LIMIT_MARKER = '[Truncated: max depth reached]';

/**
 * Walks `value` applying key- and pattern-based redaction with cycle and
 * depth guards. Shared `seen` set marks the objects on the current descent;
 * `depth` counts container levels from the root call.
 */
function redactWalk(
    value: unknown,
    key: string | undefined,
    depth: number,
    seen: WeakSet<object>
): unknown {
    // Check if the key itself indicates sensitive data
    if (key && SENSITIVE_KEYS.has(key.toLowerCase())) {
        return '[REDACTED]';
    }

    // Handle strings - check for sensitive patterns
    if (typeof value === 'string') {
        UUID_SPAN.lastIndex = 0;
        let output = '';
        let last = 0;
        for (const match of value.matchAll(UUID_SPAN)) {
            const index = match.index;
            output += redactPatterns(value.slice(last, index)) + match[0];
            last = index + match[0].length;
        }
        return output + redactPatterns(value.slice(last));
    }

    // Scalars (null, undefined, numbers, booleans, functions, ...) carry
    // nothing to walk: return as-is.
    if (value === null || typeof value !== 'object') {
        return value;
    }

    // Dates have no own enumerable keys, so the generic object branch below
    // would collapse them to `{}` (HOS-2895). Emit ISO strings; an invalid
    // Date has no ISO form (toISOString throws), so it becomes null. Dates
    // carry no children, so they never join the `seen` path: the same Date
    // referenced twice is data, not a cycle.
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value.toISOString();
    }

    // Containers from here on: stop at a repeat visit (cycle) or past the
    // depth cap, and only then start walking children. Both guards MUST run
    // before any recursion, including the Error projection below — an
    // `Error` whose `cause` chain loops back would otherwise spin forever.
    // `seen` tracks the CURRENT descent only (added here, removed in the
    // finally), so the same object referenced from two places is serialized
    // twice while a true cycle still gets the marker.
    if (seen.has(value)) {
        return CIRCULAR_MARKER;
    }
    if (depth >= MAX_REDACT_DEPTH) {
        return DEPTH_LIMIT_MARKER;
    }
    seen.add(value);
    try {
        // Handle Error instances explicitly — their fields (name, message,
        // stack, cause) are non-enumerable, so they would survive the generic
        // object branch below as `{}` after JSON.stringify, hiding the actual
        // failure. Extract them by hand so downstream serialization shows the
        // useful info.
        if (value instanceof Error) {
            const errorObj: Record<string, unknown> = {
                name: value.name,
                message: redactWalk(value.message, undefined, depth + 1, seen) as string
            };
            if (value.stack) {
                errorObj.stack = redactWalk(value.stack, undefined, depth + 1, seen) as string;
            }
            if ('cause' in value && value.cause !== undefined) {
                errorObj.cause = redactWalk(value.cause, undefined, depth + 1, seen);
            }
            return errorObj;
        }

        // Handle arrays
        if (Array.isArray(value)) {
            return value.map((item) => redactWalk(item, undefined, depth + 1, seen));
        }

        // Handle objects (recursively)
        const redacted: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) {
            redacted[k] = redactWalk(v, k, depth + 1, seen);
        }
        return redacted;
    } finally {
        seen.delete(value);
    }
}

/**
 * Redacts sensitive data from a value. HOS-1670 measured that 1.5% of random
 * UUIDs matched phone or card patterns; preserve canonical UUID spans while
 * applying the unchanged sensitive patterns to surrounding text.
 *
 * HOS-4500: the walk is cycle-tolerant and depth-capped — a circular or very
 * deep payload (Drizzle SQL, corrupted structures) collapses into explicit
 * `[Circular]` / `[Truncated: max depth reached]` markers instead of
 * overflowing the stack and throwing into the caller. Sensitive fields stay
 * masked at every reachable depth; the dropped subtree beyond the cap is
 * never emitted.
 *
 * @param value - The value to redact
 * @param key - Optional key name for context
 * @returns The redacted value
 */
export function redactSensitiveData(value: unknown, key?: string): unknown {
    return redactWalk(value, key, 0, new WeakSet());
}
