/**
 * Detects a closed-on-request account (ACC:24) in the users list.
 *
 * When an account closes at its owner's request, the closure write (ACC:24,
 * `packages/db/src/models/account-closure/account-closure.pure.ts`) pseudonymises the
 * mailbox to `deleted-<userId>@pseudonym.invalid` and replaces the display name, so the
 * personal data is gone and the row must NOT offer Restore. The constant lives in
 * `@repo/db`; the suffix check is mirrored here because the admin client must not pull
 * the database package into its bundle.
 */

/** Domain of a pseudonymised mailbox (SSOT: PSEUDONYM_EMAIL_DOMAIN in @repo/db). */
const PSEUDONYM_EMAIL_DOMAIN = 'pseudonym.invalid';

/**
 * Whether the email is the pseudonym of a closed account, so nothing personal remains
 * and Restore must not be offered.
 *
 * @param input.email The row's email (already pseudonymised for closed accounts).
 * @returns `true` when the email ends in the pseudonym domain, ignoring case.
 */
export const isPseudonymizedEmail = (input: {
    readonly email: string | null | undefined;
}): boolean => (input.email ?? '').toLowerCase().endsWith(`@${PSEUDONYM_EMAIL_DOMAIN}`);
