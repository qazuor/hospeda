import { listCreationResults } from '@repo/db';
import type { AuthorizationSearchResult, PaymentProvider } from '@repo/payments';
import { readCreationLookup } from '../../subscription/resolve-live-commitment.js';

/** One search per payer email for the whole sweep run, shared by every row that needs it. */
export type SearchesByEmail = Map<string, Promise<AuthorizationSearchResult>>;

/**
 * Every payer email the creations sweep must search for one row (HOS-2728): the row's current
 * declared email first, then the email each UNRESOLVED creation of the row was sent with.
 *
 * A same-row retry overwrites the declared email, so a creation that answered an ambiguous 409
 * under email A while the retry used email B would otherwise only be searched under B.
 *
 * @param input.subscriptionId - The pending row
 * @param input.declaredPayerEmail - The row's current lookup email
 * @returns The distinct emails to search, case-insensitively deduplicated, current one first
 */
export async function creationLookupEmails(input: {
    readonly subscriptionId: string;
    readonly declaredPayerEmail: string;
}): Promise<readonly string[]> {
    const results = await listCreationResults({ subscriptionId: input.subscriptionId });
    const emails = [input.declaredPayerEmail];
    for (const entry of results) {
        const lookup = readCreationLookup(entry);
        if (lookup.unresolved && lookup.payerEmail) emails.push(lookup.payerEmail);
    }
    const seen = new Set<string>();
    return emails.filter((email) => {
        const normalized = email.trim().toLowerCase();
        if (seen.has(normalized)) return false;
        seen.add(normalized);
        return true;
    });
}

/** The merged candidates of every search, and the failures of the searches that did not answer. */
export interface CreationCandidates extends AuthorizationSearchResult {
    /** One entry per search that failed; its candidates are unknown, never "none". */
    readonly failures: readonly unknown[];
}

/**
 * Searches every email (reusing this run's searches) and merges the candidates by provider id.
 * A search hit is only a candidate: the sweep re-reads each one by id before acting (G17).
 *
 * Every search is settled on its own (HOS-2728): one email whose search fails (an incomplete
 * list, an outage) does not throw away a hit already found under another. The failures are
 * returned so the caller never reads a partial answer as proof that nothing exists.
 *
 * @param input.emails - The emails to search
 * @param input.searches - This run's shared searches
 * @param input.provider - The payment provider
 * @returns The distinct candidates of the searches that answered, and the failures of the rest
 */
export async function searchCreationCandidates(input: {
    readonly emails: readonly string[];
    readonly searches: SearchesByEmail;
    readonly provider: PaymentProvider;
}): Promise<CreationCandidates> {
    const settled = await Promise.allSettled(
        input.emails.map((payerEmail) => {
            let search = input.searches.get(payerEmail);
            if (!search) {
                search = input.provider.searchAuthorizations({ payerEmail });
                input.searches.set(payerEmail, search);
            }
            return search;
        })
    );
    const byId = new Map<string, AuthorizationSearchResult['authorizations'][number]>();
    const failures: unknown[] = [];
    for (const result of settled) {
        if (result.status === 'rejected') {
            failures.push(result.reason);
            continue;
        }
        for (const candidate of result.value.authorizations)
            if (!byId.has(candidate.authorizationId))
                byId.set(candidate.authorizationId, candidate);
    }
    return { authorizations: [...byId.values()], failures };
}

/**
 * The unresolved creations of a row and the emails they were sent with (HOS-2728). A row whose
 * window closes with any of them may still have an authorization at the provider that no search
 * found: an empty search is not proof of absence.
 *
 * @param input.subscriptionId - The pending row
 * @returns How many creations are unresolved, and their stored lookup emails
 */
export async function readUnresolvedCreations(input: {
    readonly subscriptionId: string;
}): Promise<{ readonly count: number; readonly payerEmails: readonly string[] }> {
    const results = await listCreationResults({ subscriptionId: input.subscriptionId });
    const unresolved = results.map(readCreationLookup).filter((lookup) => lookup.unresolved);
    return {
        count: unresolved.length,
        payerEmails: unresolved.flatMap((lookup) => (lookup.payerEmail ? [lookup.payerEmail] : []))
    };
}
