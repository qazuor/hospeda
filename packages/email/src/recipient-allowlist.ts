import { createLogger } from '@repo/logger';

const logger = createLogger('email');

/**
 * Name of the environment variable that carries the recipient allowlist.
 * Read here (and validated by the consuming app's `env.ts`) so every Brevo
 * send path honours it without each caller having to thread it through.
 */
export const RECIPIENT_ALLOWLIST_ENV_VAR = 'HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST';

/** One parsed allowlist entry: a full address or a whole domain. */
export type RecipientAllowlistEntry =
    | { readonly kind: 'address'; readonly value: string }
    | { readonly kind: 'domain'; readonly value: string };

/**
 * A parsed allowlist. `null` means "no filtering" (variable unset or empty),
 * which is the production behaviour.
 */
export type RecipientAllowlist = readonly RecipientAllowlistEntry[] | null;

/**
 * Parses a comma-separated allowlist. An entry containing `@` after its first
 * character is a full address; an entry that is a bare domain (`hospeda.com.ar`)
 * or starts with `@` (`@hospeda.com.ar`) matches the whole domain. Matching is
 * case-insensitive and exact on the domain (subdomains do NOT match). A full
 * address also accepts its plus aliases (`qa@gmail.com` lets
 * `qa+c1@gmail.com` through), because a plus alias reaches the same mailbox.
 *
 * @param input - Raw variable value, possibly undefined or blank
 * @returns The parsed entries, or `null` when nothing is configured
 *
 * @example
 * ```ts
 * parseRecipientAllowlist({ raw: '@hospeda.com.ar, qa@gmail.com' });
 * ```
 */
export function parseRecipientAllowlist(input: {
    readonly raw: string | undefined;
}): RecipientAllowlist {
    const entries: RecipientAllowlistEntry[] = [];
    for (const part of (input.raw ?? '').split(',')) {
        const value = part.trim().toLowerCase();
        if (!value) continue;
        if (value.startsWith('@')) {
            const domain = value.slice(1);
            if (domain) entries.push({ kind: 'domain', value: domain });
        } else if (value.includes('@')) {
            entries.push({ kind: 'address', value });
        } else {
            entries.push({ kind: 'domain', value });
        }
    }
    return entries.length > 0 ? entries : null;
}

/**
 * Resolves the allowlist for a send: the explicit override when given
 * (tests, or a caller that holds validated config), else the environment.
 *
 * @param input - Optional raw override
 * @returns The parsed allowlist, `null` when no filtering applies
 */
export function resolveRecipientAllowlist(input: {
    readonly override?: string | undefined;
}): RecipientAllowlist {
    const raw =
        input.override === undefined ? process.env[RECIPIENT_ALLOWLIST_ENV_VAR] : input.override;
    return parseRecipientAllowlist({ raw });
}

/**
 * Whether an address may receive mail under the allowlist.
 *
 * @param input - The address and the parsed allowlist
 * @returns `true` when there is no allowlist or the address matches an entry
 */
export function isRecipientAllowed(input: {
    readonly email: string;
    readonly allowlist: RecipientAllowlist;
}): boolean {
    const { allowlist } = input;
    if (allowlist === null) return true;
    const email = input.email.trim().toLowerCase();
    const at = email.lastIndexOf('@');
    if (at < 0) return false;
    const domain = email.slice(at + 1);
    const base = stripPlusTag({ email, at });
    return allowlist.some((entry) =>
        entry.kind === 'address'
            ? entry.value === email || entry.value === base
            : entry.value === domain
    );
}

/**
 * The address without its plus tag (`qa+c1@gmail.com` → `qa@gmail.com`), or
 * `null` when the local part carries no tag or starts with `+`. Staging smoke
 * accounts are plus aliases of an allowlisted inbox; without this they were
 * dropped one by one.
 *
 * @param input - A lower-cased address and the index of its last `@`
 * @returns The base address, or `null`
 */
function stripPlusTag(input: { readonly email: string; readonly at: number }): string | null {
    const plus = input.email.indexOf('+');
    if (plus <= 0 || plus > input.at) return null;
    return `${input.email.slice(0, plus)}${input.email.slice(input.at)}`;
}

/**
 * Splits recipients into the ones to send to and the ones dropped. When any is
 * dropped, logs ONCE with the dropped DOMAINS only (never a full address).
 *
 * @param input - Addresses and the parsed allowlist
 * @returns `allowed` and `dropped`, both in input order
 */
export function partitionRecipients(input: {
    readonly emails: readonly string[];
    readonly allowlist: RecipientAllowlist;
}): { readonly allowed: readonly string[]; readonly dropped: readonly string[] } {
    const allowed: string[] = [];
    const dropped: string[] = [];
    for (const email of input.emails) {
        (isRecipientAllowed({ email, allowlist: input.allowlist }) ? allowed : dropped).push(email);
    }
    if (dropped.length > 0) {
        const domains = [
            ...new Set(dropped.map((e) => e.slice(e.lastIndexOf('@') + 1).toLowerCase()))
        ];
        logger.warn(
            `Recipient allowlist dropped ${dropped.length} recipient(s); domains: ${domains.join(', ')}`
        );
    }
    return { allowed, dropped };
}
