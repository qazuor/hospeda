import { safeExternalFetch } from '@repo/utils/safe-fetch';

/** Sends a model-list GET and returns its status and text body. */
export type ListModelsTransport = (input: {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
}) => Promise<{ readonly status: number; readonly body: string }>;

/** Pins the request to a checked public address and never follows redirects. */
export const safeListModelsTransport: ListModelsTransport = async ({ url, headers }) => {
    const result = await safeExternalFetch({ url, headers, maxRedirects: 0, timeoutMs: 15_000 });
    if (!result.ok) throw new Error('Provider request was refused or did not complete');
    return { status: result.status, body: result.body };
};
