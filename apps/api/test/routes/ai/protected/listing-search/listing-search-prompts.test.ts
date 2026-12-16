import {
    createAiService,
    DEFAULT_PROMPTS,
    invalidateConfigCache,
    invalidatePromptCache,
    StubProvider
} from '@repo/ai-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LISTING_SEARCH_CHAT_RUNNERS } from '../../../../../src/routes/ai/protected/listing-search/listing-search-chat.handler';
import { createConfiguredAiService } from '../../../../../src/services/ai-service.factory';
import { createMockUserActor } from '../../../../helpers/auth';

const { promptRows, readPrompt } = vi.hoisted(() => ({
    promptRows: new Map<string, { content: string; rules: string }>(),
    readPrompt: vi.fn()
}));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    const aiSettings = { key: 'settings_key' };
    const aiPromptVersions = { feature: 'feature', isActive: 'is_active', deletedAt: 'deleted_at' };
    return {
        ...actual,
        aiSettings,
        aiPromptVersions,
        eq: (column: unknown, value: unknown) => ({ column, value }),
        and: (...conditions: unknown[]) => conditions,
        isNull: (column: unknown) => ({ column, value: null }),
        getDb: () => ({
            select: () => ({
                from: (table: unknown) => ({
                    where: (conditions: unknown) => ({
                        limit: async () => {
                            if (table === aiPromptVersions) return readPrompt(conditions);
                            if (table !== aiSettings) throw new Error('Unexpected table');
                            return [
                                {
                                    value: {
                                        providers: { stub: { enabled: true } },
                                        features: {
                                            search: {
                                                enabled: true,
                                                primaryProvider: 'stub',
                                                fallbackChain: [],
                                                model: 'stub-model',
                                                params: {}
                                            }
                                        }
                                    }
                                }
                            ];
                        }
                    })
                })
            })
        })
    };
});

vi.mock('../../../../../src/services/ai-service.factory', () => ({
    createConfiguredAiService: vi.fn()
}));
vi.mock(
    '../../../../../src/routes/ai/protected/listing-search/listing-search.catalog',
    async (importOriginal) => ({
        ...(await importOriginal<object>()),
        loadListingCatalog: async () => ({ amenities: [], features: [] })
    })
);
vi.mock('../../../../../src/routes/ai/protected/search-chat.stream-finalize', () => ({
    finalizeSearchChatStream: ({ rawStream }: { rawStream: unknown }) => ({
        stream: rawStream,
        meta: Promise.resolve({ conversationId: null })
    })
}));

describe('editable listing search prompts at the provider boundary', () => {
    beforeEach(() => {
        promptRows.clear();
        readPrompt.mockReset().mockImplementation((conditions: [{ value: string }]) => {
            const row = promptRows.get(conditions[0].value);
            return row ? [row] : [];
        });
        invalidatePromptCache();
        invalidateConfigCache();
    });

    it.each([
        'venue',
        'experience'
    ] as const)('sends the active %s prompt and falls back without it', async (vertical) => {
        const feature = `search_${vertical}` as const;
        const provider = new StubProvider();
        const generateObject = vi.spyOn(provider, 'generateObject').mockResolvedValue({
            object: { confidence: 0.9, entities: {} },
            usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
            provider: 'stub',
            model: 'stub-model',
            finishReason: 'stop'
        });
        vi.mocked(createConfiguredAiService).mockResolvedValue(
            createAiService({ getProvider: () => provider })
        );
        const run = () =>
            LISTING_SEARCH_CHAT_RUNNERS[vertical]({
                body: {
                    vertical,
                    locale: 'es',
                    messages: [{ role: 'user', content: 'Busco en Colón' }]
                },
                actor: createMockUserActor(),
                handlerStartMs: Date.now()
            });
        const edited = {
            content: `Edited ${vertical} instructions`,
            rules: 'Keep the structured shape.'
        };
        promptRows.set(feature, edited);
        promptRows.set('search', { content: 'Accommodation only', rules: '' });

        await run();
        promptRows.delete(feature);
        invalidatePromptCache(feature);
        await run();

        expect(generateObject).toHaveBeenCalledTimes(2);
        expect(generateObject.mock.calls[0]?.[0]).toMatchObject({
            feature: 'search',
            prompt: expect.stringContaining(`${edited.content}\n\n${edited.rules}\n\nUser request:`)
        });
        expect(
            generateObject.mock.calls[1]?.[0].prompt.startsWith(
                `${DEFAULT_PROMPTS[feature]}\n\nUser request:`
            )
        ).toBe(true);
    });
});
