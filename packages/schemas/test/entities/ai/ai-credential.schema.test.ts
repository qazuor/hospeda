/** HOS-4435: the address of an AI provider is a URL, and the key can come with it. */
import { describe, expect, it } from 'vitest';
import {
    AiCredentialCreateInputSchema,
    AiCredentialUpdateInputSchema,
    AiSyncModelsPreflightInputSchema
} from '../../../src';

const KEY = 'sk-invented-not-a-real-key';

/** The three bodies that carry an address, with this one. */
const BODIES = [
    [
        'create',
        (baseURL: string) =>
            AiCredentialCreateInputSchema.safeParse({
                providerId: 'custom',
                plaintextKey: KEY,
                metadata: { baseURL }
            })
    ],
    [
        'update',
        (baseURL: string) => AiCredentialUpdateInputSchema.safeParse({ metadata: { baseURL } })
    ],
    [
        'preview',
        (baseURL: string) =>
            AiSyncModelsPreflightInputSchema.safeParse({
                providerId: 'custom',
                plaintextKey: KEY,
                baseURL
            })
    ]
] as const;

describe.each(BODIES)('address of the provider on %s', (_label, parse) => {
    it.each(['https://ai.example.com/v1', 'http://localhost:11434'])('accepts %s', (baseURL) => {
        expect(parse(baseURL).success).toBe(true);
    });

    it.each([
        'ai.example.com',
        'ftp://ai.example.com',
        'file:///etc/hosts',
        'https://user@ai.example.com',
        'https://user:invented@ai.example.com'
    ])('refuses %s', (baseURL) => {
        const parsed = parse(baseURL);

        expect(parsed.success).toBe(false);
        expect(parsed.error?.issues[0]?.path.at(-1)).toBe('baseURL');
    });
});

describe('credential metadata', () => {
    it('stays free-form apart from the address, which may be empty', () => {
        const metadata = { baseURL: '', models: ['a-model'], tier: 2 };

        expect(AiCredentialUpdateInputSchema.parse({ metadata, plaintextKey: KEY })).toEqual({
            metadata,
            plaintextKey: KEY
        });
    });
});
