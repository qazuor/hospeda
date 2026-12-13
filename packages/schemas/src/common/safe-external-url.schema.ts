import { z } from 'zod';

/**
 * The URL schemes a user-authored outbound link may use. THE single source.
 *
 * Both sides of the contract read this list and nothing else:
 * - the WRITE side, through {@link safeExternalUrl} (what a request body may
 *   persist), and
 * - the READ side, through `resolveSafeExternalUrl` in `apps/web` (what may
 *   reach an `href`), which derives its `http:` / `https:` set from here.
 *
 * An allow-list, not a deny-list: naming `javascript:` and `data:` invites the
 * next scheme nobody thought of. A static guard in `apps/web`
 * (`outbound-href-sanitization`) forbids a second copy of this list.
 */
export const SAFE_EXTERNAL_URL_SCHEMES = ['http', 'https'] as const;

/** Zod's `protocol` option takes a regex tested against the bare scheme. */
export const SAFE_EXTERNAL_URL_PROTOCOL = new RegExp(`^(${SAFE_EXTERNAL_URL_SCHEMES.join('|')})$`);

/**
 * Validator for a user-authored third-party URL that will be stored and later
 * rendered into an `href` (HOS-703): a partner's website, a sponsor's link, a
 * social profile.
 *
 * `z.string().url()` does NOT restrict the scheme: `javascript:alert(1)`,
 * `data:text/html,...` and `vbscript:msgbox(1)` all parse as valid URLs, so the
 * payload would be stored and only the render-side sanitizer would stand
 * between it and a stored XSS. This makes the WRITE contract refuse it too.
 *
 * Apply it to INPUT (create / update / owner-edit) schemas only. A response or
 * shared entity schema must stay tolerant of rows already stored, because
 * tightening a read contract turns every bad legacy row into a permanent 500.
 *
 * Uses Zod's native `protocol` option rather than a `.refine()` so the field
 * stays a plain `ZodString` and `.pick()` / `.omit()` / `.partial()` keep
 * working on schemas that embed it.
 *
 * @param message - i18n key for the validation error.
 * @returns A Zod schema accepting only `http` / `https` URLs.
 */
export const safeExternalUrl = (message: string) =>
    z.url({ protocol: SAFE_EXTERNAL_URL_PROTOCOL, message });

/** `scheme:` form of {@link SAFE_EXTERNAL_URL_SCHEMES}, the one list the read side checks. */
const ALLOWED_PROTOCOLS: readonly string[] = SAFE_EXTERNAL_URL_SCHEMES.map(
    (scheme) => `${scheme}:`
);

/**
 * Highest code point the HTML parser discards before it reads a URL's scheme.
 *
 * `"\u0001javascript:alert(1)"` reaches the browser as `javascript:alert(1)`,
 * so those bytes have to be stripped here too — otherwise a check on the raw
 * string disagrees with what the browser will actually navigate to.
 * `String.trim()` alone is not enough: it drops whitespace but leaves
 * `\u0001`-`\u0008`.
 *
 * Done with a code-point scan rather than a regex character class on purpose:
 * a regex would need literal control characters in the source, which is both a
 * lint violation and a thing that silently corrupts on copy/paste.
 */
const MAX_IGNORED_LEADING_CODE_POINT = 0x20;

/**
 * Strips the leading bytes an HTML parser would ignore, so the scheme this
 * function inspects is the scheme the browser will act on.
 *
 * @param value - Raw candidate string.
 * @returns The value without its ignorable prefix.
 */
function stripIgnorableLeadingChars(value: string): string {
    let start = 0;
    while (start < value.length && value.charCodeAt(start) <= MAX_IGNORED_LEADING_CODE_POINT) {
        start += 1;
    }
    return value.slice(start);
}

/**
 * Returns the URL when it is safe to place in an outbound `href`, or
 * `undefined` when it is not. Callers must omit the link entirely on
 * `undefined` — never fall back to the raw value.
 *
 * ## Why schema validation is not enough
 *
 * `z.string().url()` does **not** restrict the scheme. Verified empirically
 * against this repo's Zod version: `javascript:alert(1)`,
 * `data:text/html,<script>…</script>` and `vbscript:msgbox(1)` all parse as
 * valid URLs. A field typed `z.string().url()` is therefore still a stored-XSS
 * sink the moment it is rendered into an `href`, and the type gives a false
 * sense of safety precisely because it looks like validation.
 *
 * This matters most where the value is authored by an end user rather than by
 * staff: an accommodation's contact website and social links (H-118) are
 * written by the host in the editor and published with no review in between.
 *
 * @param value - Candidate URL, typically straight from the API payload.
 * @returns The trimmed URL when its scheme is http/https, otherwise `undefined`.
 *
 * @example
 * ```ts
 * resolveSafeExternalUrl('https://cheroga.com.ar'); // 'https://cheroga.com.ar'
 * resolveSafeExternalUrl('javascript:alert(1)');    // undefined
 * ```
 */
export function resolveSafeExternalUrl(value: string | null | undefined): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }

    const candidate = stripIgnorableLeadingChars(value).trim();
    if (candidate.length === 0) {
        return undefined;
    }

    let parsed: URL;
    try {
        parsed = new URL(candidate);
    } catch {
        // Relative and protocol-relative values land here; neither is an
        // external link whose destination we can vouch for.
        return undefined;
    }

    return ALLOWED_PROTOCOLS.includes(parsed.protocol.toLowerCase()) ? candidate : undefined;
}
