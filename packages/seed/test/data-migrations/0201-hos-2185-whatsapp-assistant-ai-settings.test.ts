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
} from '../../src/data-migrations/0201-hos-2185-whatsapp-assistant-ai-settings.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

const NEW_KEYS = ['whatsapp_assistant', 'whatsapp_assistant_step'] as const;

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
    params: { reasoningEffort: 'none' }
};

function settingsValue(omit: readonly string[] = NEW_KEYS) {
    return {
        providers: { openai: { enabled: true }, stub: { enabled: true } },
        features: Object.fromEntries(
            AiFeatureSchema.options
                .filter((key) => !omit.includes(key))
                .map((key) => [key, { ...CHAT }])
        ) as Record<string, typeof CHAT>
    };
}

type Saved = ReturnType<typeof settingsValue>;

describe('0201 HOS-2185 WhatsApp assistant AI settings migration', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is a non-destructive required migration named after its file', () => {
        expect(meta).toEqual({
            name: '0201-hos-2185-whatsapp-assistant-ai-settings',
            group: 'required',
            destructive: false
        });
    });

    it('adds both features DISABLED, inheriting the chat provider, fallback and model', async () => {
        const value = settingsValue();
        mockRows.mockResolvedValueOnce([{ value }]);

        const result = await up(fakeContext());

        expect(result.counts?.featuresAdded).toBe(2);
        const next = mockSet.mock.calls[0]?.[0].value as Saved;
        for (const key of NEW_KEYS) {
            expect(next.features[key]).toEqual({ ...CHAT, enabled: false });
        }
        expect(next.features.chat).toEqual(CHAT);
    });

    it('refuses to write when the patched blob is still invalid (chat entry missing)', async () => {
        const value = settingsValue();
        const { chat: _chat, ...withoutChat } = value.features;
        mockRows.mockResolvedValueOnce([{ value: { ...value, features: withoutChat } }]);

        await expect(up(fakeContext())).rejects.toThrow(/AiSettingsValueSchema/);
        expect(mockSet).not.toHaveBeenCalled();
    });

    it('runs before 0210: tolerates the absent whatsapp_transcription key and leaves it absent', async () => {
        // Arrange: prod state at the 2026-12-13 promotion. Today's schema
        // already demands whatsapp_transcription, which 0210 adds later.
        const value = settingsValue([...NEW_KEYS, 'whatsapp_transcription']);
        mockRows.mockResolvedValueOnce([{ value }]);

        // Act
        const result = await up(fakeContext());

        // Assert
        expect(result.counts?.featuresAdded).toBe(2);
        const next = mockSet.mock.calls[0]?.[0].value as Saved;
        for (const key of NEW_KEYS) {
            expect(next.features[key]).toEqual({ ...CHAT, enabled: false });
        }
        expect('whatsapp_transcription' in next.features).toBe(false);
    });

    it('still refuses an unrelated invalid blob even when whatsapp_transcription is also absent', async () => {
        const value = settingsValue([...NEW_KEYS, 'whatsapp_transcription']);
        const { chat: _chat, ...withoutChat } = value.features;
        mockRows.mockResolvedValueOnce([{ value: { ...value, features: withoutChat } }]);

        await expect(up(fakeContext())).rejects.toThrow(/features\.chat/);
        expect(mockSet).not.toHaveBeenCalled();
    });

    it('refuses a present-but-malformed whatsapp_transcription entry', async () => {
        const value = settingsValue(NEW_KEYS) as {
            providers: Saved['providers'];
            features: Record<string, unknown>;
        };
        value.features.whatsapp_transcription = { enabled: 'yes' };
        mockRows.mockResolvedValueOnce([{ value }]);

        await expect(up(fakeContext())).rejects.toThrow(/whatsapp_transcription/);
        expect(mockSet).not.toHaveBeenCalled();
    });

    it('never overwrites an operator-edited key and adds only the missing one', async () => {
        const value = settingsValue(['whatsapp_assistant_step']);
        const edited = { ...CHAT, model: 'custom-model' };
        value.features.whatsapp_assistant = edited;
        mockRows.mockResolvedValueOnce([{ value }]);

        const result = await up(fakeContext());

        expect(result.counts?.featuresAdded).toBe(1);
        const next = mockSet.mock.calls[0]?.[0].value as Saved;
        expect(next.features.whatsapp_assistant).toEqual(edited);
        expect(next.features.whatsapp_assistant_step).toEqual({ ...CHAT, enabled: false });
    });

    it('is idempotent: a re-run with both keys present writes nothing', async () => {
        const value = settingsValue([]);
        mockRows.mockResolvedValueOnce([{ value }]);

        const result = await up(fakeContext());

        expect(result.counts?.featuresAdded).toBe(0);
        expect(mockSet).not.toHaveBeenCalled();
    });

    it('does nothing when the global settings row is absent', async () => {
        mockRows.mockResolvedValueOnce([]);

        const result = await up(fakeContext());

        expect(result.counts?.featuresAdded).toBe(0);
        expect(mockSet).not.toHaveBeenCalled();
    });
});
