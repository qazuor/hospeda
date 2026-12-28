/**
 * Which server an AI provider credential may point at, and when changing it needs
 * the key again (HOS-4435, SEC: SSRF and key exfiltration).
 *
 * The stored key travels to whatever address the credential names. So the address
 * has to be a public HTTPS one, and moving it to another server without typing the
 * key again would hand the stored key to that server.
 *
 * @module services/ai-provider-url
 */

import {
    AI_KEY_REQUIRED_FOR_NEW_HOST_REASON,
    AI_PROVIDER_URL_FIELD,
    AI_PROVIDER_URL_NOT_ALLOWED_REASON,
    getKnownProvider,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { checkExternalUrl } from '@repo/utils/safe-fetch';

/** The only hosts of the local exception, as `URL.hostname` spells them. */
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An address to judge, and the environment to judge it in. */
export interface AiProviderUrlInput {
    readonly url: string;
    /** `NODE_ENV`, passed in so the exception can be tested in every environment. */
    readonly nodeEnv: string;
}

/**
 * Whether this is a provider running on the developer's own machine (Ollama): the
 * one exception to "public HTTPS only". Only with `NODE_ENV` equal to `development`
 * and a loopback host, so staging and production never meet it.
 *
 * @param input - {@link AiProviderUrlInput}
 * @returns `true` when the address is exempt.
 */
export const isLocalAiProvider = ({ url, nodeEnv }: AiProviderUrlInput): boolean => {
    if (nodeEnv !== 'development' || !URL.canParse(url)) return false;
    const { protocol, hostname, username, password } = new URL(url);
    return (
        (protocol === 'http:' || protocol === 'https:') &&
        username === '' &&
        password === '' &&
        LOCAL_HOSTS.has(hostname)
    );
};

/**
 * Refuses an address that is not a public HTTPS one. It resolves DNS and requests
 * nothing. The refusal never says what the name resolves to, nor which check failed:
 * that would turn the form into a probe of the internal network.
 *
 * @param input - {@link AiProviderUrlInput}
 * @throws ServiceError VALIDATION_ERROR, reason `AI_PROVIDER_URL_NOT_ALLOWED`.
 */
export const assertAiProviderUrl = async ({ url, nodeEnv }: AiProviderUrlInput): Promise<void> => {
    if (isLocalAiProvider({ url, nodeEnv })) return;
    const { ok } = await checkExternalUrl({ url });
    if (!ok) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'The provider address must be a public HTTPS address',
            { field: AI_PROVIDER_URL_FIELD, reason: AI_PROVIDER_URL_NOT_ALLOWED_REASON },
            AI_PROVIDER_URL_NOT_ALLOWED_REASON
        );
    }
};

/**
 * Reads the address out of a credential's metadata.
 *
 * @param input - `{ metadata }`, stored or incoming.
 * @returns The address, or `null` when it is absent or empty.
 */
export const readAiProviderUrl = ({
    metadata
}: {
    readonly metadata: Readonly<Record<string, unknown>> | null | undefined;
}): string | null => {
    const url = metadata?.baseURL;
    return typeof url === 'string' && url.trim() !== '' ? url : null;
};

/**
 * The server (protocol, host and port) a credential points at. No address means the
 * provider's own one, from the catalog; a provider outside it has none (`null`).
 */
const resolveOrigin = ({
    providerId,
    url
}: {
    readonly providerId: string;
    readonly url: string | null;
}): string | null => {
    const effective = url ?? getKnownProvider(providerId)?.baseURL ?? null;
    if (effective === null) return null;
    // A stored value that is not a URL matches nothing, so correcting it needs the key.
    return URL.canParse(effective) ? new URL(effective).origin : effective;
};

/**
 * Refuses moving a credential to another server without its key. Another path of the
 * same server is not a move.
 *
 * @param input - `{ providerId, storedUrl, nextUrl, hasKey }`, `null` for no address.
 * @throws ServiceError VALIDATION_ERROR, reason `AI_KEY_REQUIRED_FOR_NEW_HOST`.
 */
export const assertKeyForNewAiProviderHost = ({
    providerId,
    storedUrl,
    nextUrl,
    hasKey
}: {
    readonly providerId: string;
    readonly storedUrl: string | null;
    readonly nextUrl: string | null;
    readonly hasKey: boolean;
}): void => {
    if (hasKey) return;
    if (
        resolveOrigin({ providerId, url: storedUrl }) !==
        resolveOrigin({ providerId, url: nextUrl })
    ) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Changing the server of a provider requires its key again',
            { field: 'plaintextKey', reason: AI_KEY_REQUIRED_FOR_NEW_HOST_REASON },
            AI_KEY_REQUIRED_FOR_NEW_HOST_REASON
        );
    }
};
