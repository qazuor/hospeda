/**
 * The request that lists the models of a provider at an operator-supplied address
 * (HOS-4435, SEC: SSRF and key exfiltration).
 *
 * It carries the provider key, so it goes through `safeExternalFetch`: the connection
 * is pinned to the address that passed the check, and no redirect is followed.
 *
 * @module services/ai-provider-fetch
 */

import { safeExternalFetch } from '@repo/utils/safe-fetch';

/** Some providers build the list slowly; the wrapper's own default is 8 seconds. */
const LIST_MODELS_TIMEOUT_MS = 15_000;

/** Statuses whose `Response` cannot carry a body. */
const BODYLESS_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);

/**
 * `fetch` for a GET with a small body, which is all listing models needs. It does not
 * stream and takes no request body, so it cannot carry a generation.
 *
 * @param url - The address to request.
 * @param init - Only `headers` is read.
 * @returns The provider's response, whatever its status.
 * @throws Error when the request was refused or did not complete. The message never says
 *   what the name resolves to.
 */
export const fetchAiProviderModels = async (url: string, init?: RequestInit): Promise<Response> => {
    const result = await safeExternalFetch({
        url,
        headers: Object.fromEntries(new Headers(init?.headers)),
        maxRedirects: 0,
        timeoutMs: LIST_MODELS_TIMEOUT_MS
    });
    if (!result.ok) {
        throw new Error('the request was refused or did not complete');
    }
    return new Response(BODYLESS_STATUSES.has(result.status) ? null : result.body, {
        status: result.status
    });
};
