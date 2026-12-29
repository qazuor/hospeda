import type { ListModelsTransport } from '@repo/ai-core';

/** Lists models on the loopback Ollama server, only after the caller checks the environment. */
export const localListModelsTransport: ListModelsTransport = async ({ url, headers }) => {
    const response = await fetch(url, {
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000)
    });
    return { status: response.status, body: await response.text() };
};
