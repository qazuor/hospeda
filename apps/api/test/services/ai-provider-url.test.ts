/**
 * HOS-4435 (AC-F5-10.7, AC-F5-10.8): which address an AI credential may point at, and
 * when moving it needs the key again. The real `checkExternalUrl` runs; only DNS is
 * replaced.
 */
import { isIP } from 'node:net';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }));

vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }));
// The global setup replaces the package with a mock whose `ServiceError` is another class.
vi.mock('@repo/service-core', async (importOriginal) =>
    importOriginal<typeof import('@repo/service-core')>()
);

import {
    assertAiProviderUrl,
    assertKeyForNewAiProviderHost,
    isLocalAiProvider,
    readAiProviderUrl
} from '../../src/services/ai-provider-url';

const PUBLIC_URL = 'https://ai.example.com/v1';

/** The refusal of an address, or `null` when it is accepted. */
const refusalOf = async (input: { readonly url: string; readonly nodeEnv: string }) =>
    assertAiProviderUrl(input).then(
        () => null,
        (error: unknown) => error as ServiceError
    );

beforeEach(() => {
    // As the real one: an IP resolves to itself. Any name resolves to a public address.
    lookup
        .mockReset()
        .mockImplementation(async (host: string) => [
            { address: isIP(host) ? host : '93.184.216.34', family: 4 }
        ]);
});

describe('assertAiProviderUrl', () => {
    it('accepts a public https address', async () => {
        expect(await refusalOf({ url: PUBLIC_URL, nodeEnv: 'production' })).toBeNull();
    });

    it.each([
        ['http', 'http://ai.example.com/v1'],
        ['a loopback address', 'https://127.0.0.1/v1'],
        ['a private address', 'https://10.0.0.5/v1'],
        ['the cloud metadata address', 'https://169.254.169.254/latest'],
        ['a user in it', 'https://user:invented@ai.example.com/v1'],
        ['something that is not a URL', 'ai.example.com']
    ])('refuses %s', async (_label, url) => {
        const refusal = await refusalOf({ url, nodeEnv: 'production' });

        expect(refusal).toBeInstanceOf(ServiceError);
        expect(refusal).toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            reason: 'AI_PROVIDER_URL_NOT_ALLOWED',
            details: { field: 'metadata.baseURL', reason: 'AI_PROVIDER_URL_NOT_ALLOWED' }
        });
    });

    it('refuses a name that resolves to the internal network, without saying where to', async () => {
        lookup.mockResolvedValue([{ address: '10.1.2.3', family: 4 }]);

        const refusal = await refusalOf({ url: PUBLIC_URL, nodeEnv: 'production' });

        expect(refusal?.reason).toBe('AI_PROVIDER_URL_NOT_ALLOWED');
        expect(`${refusal?.message}${JSON.stringify(refusal?.details)}`).not.toContain('10.1.2.3');
    });
});

describe('the local exception', () => {
    const LOCAL = [
        'http://localhost:11434/v1',
        'http://127.0.0.1:11434/v1',
        'http://[::1]:11434/v1'
    ];

    it.each(LOCAL)('accepts %s in development and nowhere else', async (url) => {
        expect(await refusalOf({ url, nodeEnv: 'development' })).toBeNull();
        for (const nodeEnv of ['test', 'production', 'staging', '']) {
            expect(isLocalAiProvider({ url, nodeEnv })).toBe(false);
            expect(await refusalOf({ url, nodeEnv })).not.toBeNull();
        }
    });

    it.each([
        'http://10.0.0.5:11434',
        'http://192.168.1.10:11434',
        'http://localhost.example.com:11434',
        'ftp://localhost/models',
        'http://user:invented@localhost:11434'
    ])('does not cover %s in development either', async (url) => {
        expect(await refusalOf({ url, nodeEnv: 'development' })).not.toBeNull();
    });
});

describe('assertKeyForNewAiProviderHost', () => {
    const moves = (input: {
        readonly providerId?: string;
        readonly storedUrl: string | null;
        readonly nextUrl: string | null;
        readonly hasKey?: boolean;
    }) => {
        try {
            assertKeyForNewAiProviderHost({ providerId: 'custom', hasKey: false, ...input });
            return null;
        } catch (error) {
            return (error as ServiceError).reason;
        }
    };

    it.each([
        ['another host', 'https://other.example.com/v1'],
        ['another port', 'https://ai.example.com:8443/v1'],
        ['another protocol', 'http://ai.example.com/v1'],
        ['no address, on a provider without one of its own', null]
    ])('needs the key for %s', (_label, nextUrl) => {
        expect(moves({ storedUrl: PUBLIC_URL, nextUrl })).toBe('AI_KEY_REQUIRED_FOR_NEW_HOST');
        expect(moves({ storedUrl: PUBLIC_URL, nextUrl, hasKey: true })).toBeNull();
    });

    it('does not need it for another path of the same server', () => {
        expect(
            moves({ storedUrl: PUBLIC_URL, nextUrl: 'https://AI.example.com:443/v2' })
        ).toBeNull();
    });

    it('reads an empty address as the one of the provider', () => {
        const openai = { providerId: 'openai' };
        const own = 'https://api.openai.com/v1';

        expect(moves({ ...openai, storedUrl: own, nextUrl: null })).toBeNull();
        expect(moves({ ...openai, storedUrl: null, nextUrl: own })).toBeNull();
        expect(moves({ ...openai, storedUrl: null, nextUrl: PUBLIC_URL })).toBe(
            'AI_KEY_REQUIRED_FOR_NEW_HOST'
        );
    });
});

describe('readAiProviderUrl', () => {
    it.each([
        [{ baseURL: PUBLIC_URL }, PUBLIC_URL],
        [{ baseURL: '' }, null],
        [{ baseURL: 5 }, null],
        [{}, null],
        [null, null]
    ])('reads %j', (metadata, expected) => {
        expect(readAiProviderUrl({ metadata })).toBe(expected);
    });
});
