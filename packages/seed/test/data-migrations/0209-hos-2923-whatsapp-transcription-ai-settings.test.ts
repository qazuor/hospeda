import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRows, mockUpdate, mockSet } = vi.hoisted(() => ({
    mockRows: vi.fn(),
    mockUpdate: vi.fn(),
    mockSet: vi.fn()
}));
vi.mock('@repo/db', () => ({
    aiSettings: { key: 'key-column', value: 'value-column' },
    eq: vi.fn((left: unknown, right: unknown) => ({ left, right })),
    SYSTEM_USER_ID: '00000000-0000-4000-8000-000000000001'
}));

import { AiFeatureSchema } from '@repo/schemas';
import {
    meta,
    up
} from '../../src/data-migrations/0209-hos-2923-whatsapp-transcription-ai-settings.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

const KEY = 'whatsapp_transcription';

function fakeContext(): SeedMigrationCtx {
    const db = {
        select: () => ({ from: () => ({ where: () => ({ limit: mockRows }) }) }),
        update: () => ({ set: mockSet })
    };
    mockSet.mockReturnValue({ where: mockUpdate });
    mockUpdate.mockResolvedValue([]);
    return {
        db: db as unknown as SeedMigrationCtx['db'],
        actor: {} as SeedMigrationCtx['actor'],
        models: {} as SeedMigrationCtx['models'],
        services: {} as SeedMigrationCtx['services'],
        helpers: { safeDelete: vi.fn() } as unknown as SeedMigrationCtx['helpers']
    };
}

const CHAT = {
    enabled: true,
    primaryProvider: 'openai',
    fallbackChain: ['stub'],
    model: 'gpt-6-luna',
    params: {}
};

function settingsValue(input: {
    readonly omit?: readonly string[];
    readonly providers?: Record<string, { enabled: boolean }>;
}) {
    const omit = input.omit ?? [KEY];
    return {
        providers: input.providers ?? { openai: { enabled: true }, stub: { enabled: true } },
        features: Object.fromEntries(
            AiFeatureSchema.options
                .filter((key) => !omit.includes(key))
                .map((key) => [key, { ...CHAT }])
        ) as Record<string, Record<string, unknown>>
    };
}

type Saved = ReturnType<typeof settingsValue>;

describe('0209 HOS-2923 WhatsApp transcription AI settings migration', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is a non-destructive required migration named after its file', () => {
        // Assert
        expect(meta).toEqual({
            name: '0209-hos-2923-whatsapp-transcription-ai-settings',
            group: 'required',
            destructive: false
        });
    });

    it('adds the feature on OpenAI with gpt-transcribe, enabled, without a fallback', async () => {
        // Arrange
        mockRows.mockResolvedValueOnce([{ value: settingsValue({}) }]);

        // Act
        const result = await up(fakeContext());

        // Assert
        expect(result.counts?.featuresAdded).toBe(1);
        const next = mockSet.mock.calls[0]?.[0].value as Saved;
        expect(next.features[KEY]).toEqual({
            enabled: true,
            primaryProvider: 'openai',
            fallbackChain: [],
            model: 'gpt-transcribe',
            params: {},
            dailyLimitPerUser: 30
        });
        expect(next.features.chat).toEqual(CHAT);
    });

    it('adds it disabled on the stub provider when the blob has no OpenAI provider', async () => {
        // Arrange
        mockRows.mockResolvedValueOnce([
            { value: settingsValue({ providers: { stub: { enabled: true } } }) }
        ]);

        // Act
        await up(fakeContext());

        // Assert
        const next = mockSet.mock.calls[0]?.[0].value as Saved;
        expect(next.features[KEY]).toMatchObject({
            enabled: false,
            primaryProvider: 'stub',
            dailyLimitPerUser: 30
        });
    });

    it('never overwrites an operator-edited entry (idempotent re-run)', async () => {
        // Arrange
        const value = settingsValue({ omit: [] });
        mockRows.mockResolvedValueOnce([{ value }]);

        // Act
        const result = await up(fakeContext());

        // Assert
        expect(result.counts?.featuresAdded).toBe(0);
        expect(mockSet).not.toHaveBeenCalled();
    });

    it('refuses to write when the patched blob is still invalid', async () => {
        // Arrange
        const value = settingsValue({ omit: [KEY, 'chat'] });
        mockRows.mockResolvedValueOnce([{ value }]);

        // Act + Assert
        await expect(up(fakeContext())).rejects.toThrow(/AiSettingsValueSchema/);
        expect(mockSet).not.toHaveBeenCalled();
    });

    it('does nothing when the global settings row is absent', async () => {
        // Arrange
        mockRows.mockResolvedValueOnce([]);

        // Act
        const result = await up(fakeContext());

        // Assert
        expect(result.counts?.featuresAdded).toBe(0);
        expect(mockSet).not.toHaveBeenCalled();
    });
});
