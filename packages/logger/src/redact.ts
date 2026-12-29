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
 * Keys for sensitive data that should be redacted from logs. The source list
 * keeps the historical mixed spellings; matching is done against the
 * {@link normalizeSensitiveKey} form of each entry (see
 * {@link SENSITIVE_KEY_LOOKUP}).
 * @internal
 */
const SENSITIVE_KEYS: readonly string[] = [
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
];

/**
 * Key normalization shared by the sensitive-key list and every incoming key
 * (HOS-4507): lowercase and without `_`/`-` separators, so `accessToken`,
 * `ACCESS_TOKEN` and `access-token` all reduce to the same form. The old
 * comparison lowercased the incoming key but matched it against camelCase
 * list entries, so every multi-word camelCase key (`accessToken`,
 * `refreshToken`, `cardNumber`, …) leaked unmasked.
 */
function normalizeSensitiveKey(key: string): string {
    const lowered = key.toLowerCase();
    // Fast path for the common case (no separators): skip the regex and its
    // allocations — this function runs on every key of every logged payload.
    return lowered.includes('_') || lowered.includes('-') ? lowered.replace(/[_-]/g, '') : lowered;
}

/**
 * Normalized lookup for {@link SENSITIVE_KEYS}, built once at module load
 * (HOS-4507). Matching is always against the WHOLE normalized key via a set
 * lookup — never a fragment — so `session` does not mask `sessionCount`.
 * @internal
 */
const SENSITIVE_KEY_LOOKUP: ReadonlySet<string> = new Set(
    SENSITIVE_KEYS.map(normalizeSensitiveKey)
);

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
 * Total number of values one redaction walk may visit, mirroring
 * `DEFAULT_CAP_OPTIONS.maxNodes` in `cap-data.ts` (HOS-4507). The `seen` guard
 * only stops a cycle along the CURRENT descent, so a densely cyclic graph —
 * every object linked to every other — makes the walk enumerate exponentially
 * many distinct paths (measured before the cap: a 10-object clique took
 * 3.4 s, an 11-object one 39 s). The budget bounds the whole walk to the
 * explicit marker below. Chosen generously: the typical API payload measured
 * for this issue is ~130 nodes, so ordinary records pass through untouched;
 * a dropped subtree is never emitted unmasked, matching the depth-cap
 * semantics.
 */
const MAX_REDACT_NODES = 1000;

/**
 * Longest array the walk copies (HOS-4507). Without it one long list spends the
 * whole {@link MAX_REDACT_NODES} budget and every field logged after it — the
 * `error` and the `requestId` included — comes out as the marker. A longer array
 * keeps one item less plus a `[+N more]` entry, so the result still fits the same
 * limit in `cap-data.ts` and is not cut a second time with a wrong count.
 */
const MAX_REDACT_ARRAY_ITEMS = 100;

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
 * Marker for a walk that ran out of the {@link MAX_REDACT_NODES} budget.
 */
const NODE_LIMIT_MARKER = '[Truncated: max nodes reached]';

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
 * HOS-4507: the walk is also node-capped (see {@link MAX_REDACT_NODES}) so a
 * densely cyclic payload cannot enumerate exponentially many paths, and an
 * object's own `toJSON` function is followed instead of copied: JSON.stringify
 * would invoke a surviving `toJSON` on the redacted output, and its result
 * must go through the same redaction as anything else.
 *
 * @param value - The value to redact
 * @param key - Optional key name for context
 * @returns The redacted value
 */
export function redactSensitiveData(value: unknown, key?: string): unknown {
    // Shared node budget for the whole descent (mirrors cap-data's maxNodes):
    // every visited value costs one node, whatever it is.
    let remainingNodes = MAX_REDACT_NODES;

    /**
     * Walks `node` applying key- and pattern-based redaction with cycle,
     * depth and node guards. Shared `seen` set marks the objects on the
     * current descent; `depth` counts container levels from the root call.
     */
    const walk = (
        node: unknown,
        nodeKey: string | undefined,
        depth: number,
        seen: WeakSet<object>
    ): unknown => {
        if (remainingNodes <= 0) {
            return NODE_LIMIT_MARKER;
        }
        remainingNodes -= 1;

        // Check if the key itself indicates sensitive data. The WHOLE
        // normalized key is matched — never a fragment (HOS-4507) — so
        // `session` does not mask `sessionCount`.
        if (nodeKey && SENSITIVE_KEY_LOOKUP.has(normalizeSensitiveKey(nodeKey))) {
            return '[REDACTED]';
        }

        // Handle strings - check for sensitive patterns
        if (typeof node === 'string') {
            UUID_SPAN.lastIndex = 0;
            let output = '';
            let last = 0;
            for (const match of node.matchAll(UUID_SPAN)) {
                const index = match.index;
                output += redactPatterns(node.slice(last, index)) + match[0];
                last = index + match[0].length;
            }
            return output + redactPatterns(node.slice(last));
        }

        // Scalars (null, undefined, numbers, booleans, functions, ...) carry
        // nothing to walk: return as-is.
        if (node === null || typeof node !== 'object') {
            return node;
        }

        // Dates have no own enumerable keys, so the generic object branch below
        // would collapse them to `{}` (HOS-2895). Emit ISO strings; an invalid
        // Date has no ISO form (toISOString throws), so it becomes null. Dates
        // carry no children, so they never join the `seen` path: the same Date
        // referenced twice is data, not a cycle.
        if (node instanceof Date) {
            return Number.isNaN(node.getTime()) ? null : node.toISOString();
        }

        // Containers from here on: stop at a repeat visit (cycle) or past the
        // depth cap, and only then start walking children. Both guards MUST run
        // before any recursion, including the Error projection below — an
        // `Error` whose `cause` chain loops back would otherwise spin forever.
        // `seen` tracks the CURRENT descent only (added here, removed in the
        // finally), so the same object referenced from two places is serialized
        // twice while a true cycle still gets the marker.
        if (seen.has(node)) {
            return CIRCULAR_MARKER;
        }
        if (depth >= MAX_REDACT_DEPTH) {
            return DEPTH_LIMIT_MARKER;
        }
        seen.add(node);
        try {
            // HOS-4507: JSON.stringify replaces a value that has an own
            // `toJSON` function with that function's result, and would invoke
            // the function again on whatever the redactor returns. Follow the
            // same contract here: walk the result (so nothing it returns
            // escapes redaction) and never keep the function itself. The node
            // is already in `seen`, so a `toJSON` returning its own object
            // collapses into the circular marker instead of looping.
            if (
                Object.hasOwn(node, 'toJSON') &&
                typeof (node as { toJSON?: unknown }).toJSON === 'function'
            ) {
                try {
                    return walk((node as { toJSON: () => unknown }).toJSON(), nodeKey, depth, seen);
                } catch {
                    // A throwing `toJSON` falls through to the own entries
                    // below, walked without the function itself.
                }
            }

            // Handle Error instances explicitly — their fields (name, message,
            // stack, cause) are non-enumerable, so they would survive the generic
            // object branch below as `{}` after JSON.stringify, hiding the actual
            // failure. Extract them by hand so downstream serialization shows the
            // useful info.
            if (node instanceof Error) {
                const errorObj: Record<string, unknown> = {
                    name: node.name,
                    message: walk(node.message, undefined, depth + 1, seen) as string
                };
                if (node.stack) {
                    errorObj.stack = walk(node.stack, undefined, depth + 1, seen) as string;
                }
                if ('cause' in node && node.cause !== undefined) {
                    errorObj.cause = walk(node.cause, undefined, depth + 1, seen);
                }
                return errorObj;
            }

            // Handle arrays
            if (Array.isArray(node)) {
                const isLong = node.length > MAX_REDACT_ARRAY_ITEMS;
                const items: readonly unknown[] = isLong
                    ? node.slice(0, MAX_REDACT_ARRAY_ITEMS - 1)
                    : node;
                const redactedItems = items.map((item) => walk(item, undefined, depth + 1, seen));
                if (isLong) {
                    redactedItems.push(`[+${node.length - items.length} more]`);
                }
                return redactedItems;
            }

            // Handle objects (recursively)
            const redacted: Record<string, unknown> = {};
            for (const [entryKey, entryValue] of Object.entries(node)) {
                // HOS-4507: an own `toJSON` function is never copied — its
                // result was already walked above (or it threw, and the
                // entries replace it), and a surviving function could hand
                // unredacted data to a later JSON.stringify.
                if (entryKey === 'toJSON' && typeof entryValue === 'function') {
                    continue;
                }
                redacted[entryKey] = walk(entryValue, entryKey, depth + 1, seen);
            }
            return redacted;
        } finally {
            seen.delete(node);
        }
    };

    return walk(value, key, 0, new WeakSet());
}
