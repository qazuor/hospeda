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

/**
 * Searches every email (reusing this run's searches) and merges the candidates by provider id.
 * A search hit is only a candidate: the sweep re-reads each one by id before acting (G17).
 *
 * @param input.emails - The emails to search
 * @param input.searches - This run's shared searches
 * @param input.provider - The payment provider
 * @returns The distinct candidates across every search
 */
export async function searchCreationCandidates(input: {
    readonly emails: readonly string[];
    readonly searches: SearchesByEmail;
    readonly provider: PaymentProvider;
}): Promise<AuthorizationSearchResult> {
    const found = await Promise.all(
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
    for (const result of found)
        for (const candidate of result.authorizations)
            if (!byId.has(candidate.authorizationId))
                byId.set(candidate.authorizationId, candidate);
    return { authorizations: [...byId.values()] };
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
