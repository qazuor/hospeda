/**
 * HOS-4435: a request that carries the key to an operator-supplied address never follows
 * a redirect. Against two real local servers: the first redirects to the second, which
 * records whatever reaches it.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { listProviderModels } from '../src/providers/list-models.js';
import { OpenAiAdapter } from '../src/providers/vercel-openai.adapter.js';

const INVENTED_KEY = 'sk-invented-not-a-real-key';
const asked: string[] = [];
const stolen: string[] = [];
let redirecting: Server;
let other: Server;
let baseURL: string;

const listen = (server: Server): Promise<string> =>
    new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () =>
            resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
        );
    });

beforeAll(async () => {
    other = createServer((request, response) => {
        stolen.push(request.url ?? '');
        response.end('{}');
    });
    const target = await listen(other);
    redirecting = createServer((request, response) => {
        asked.push(request.url ?? '');
        response.writeHead(307, { location: `${target}${request.url}` }).end();
    });
    baseURL = `${await listen(redirecting)}/v1`;
});

afterAll(() => {
    redirecting.close();
    other.close();
});

beforeEach(() => {
    asked.length = 0;
    stolen.length = 0;
});

describe('requests to an operator-supplied address', () => {
    const adapter = () => new OpenAiAdapter({ apiKey: INVENTED_KEY, baseURL });

    it.each([
        [
            'generating text',
            () => adapter().generateText({ feature: 'text_improve', locale: 'es', prompt: 'hola' })
        ],
        [
            'transcribing audio',
            () =>
                adapter().transcribeAudio({
                    audio: new Uint8Array([79, 103, 103, 83]),
                    mediaType: 'audio/ogg'
                })
        ]
    ])('%s fails on a redirect instead of following it', async (_label, send) => {
        await expect(send()).rejects.toThrow();

        expect(asked.length).toBeGreaterThan(0);
        expect(stolen).toEqual([]);
    });

    // The default transport refuses this loopback address before it opens a connection.
    it('listing models never reaches either address', async () => {
        await expect(
            listProviderModels({ providerId: 'custom', apiKey: INVENTED_KEY, baseURL })
        ).rejects.toThrow();

        expect(asked).toEqual([]);
        expect(stolen).toEqual([]);
    });
});
