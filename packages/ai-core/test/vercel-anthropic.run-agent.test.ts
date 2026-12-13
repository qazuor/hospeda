/**
 * Unit tests for `AnthropicAdapter.runAgent` (HOS-2185 T-003).
 *
 * The `ai` module is mocked as in `vercel-anthropic.adapter.test.ts`: no
 * network, no real key. `tool` is an identity and `stepCountIs` returns a
 * marker so the test can see the step cap forwarded to `generateText`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const { mockGenerateText, mockStepCountIs, mockCreateAnthropic, mockAnthropicProvider } =
    vi.hoisted(() => {
        const mockAnthropicProvider = vi.fn();
        return {
            mockGenerateText: vi.fn(),
            mockStepCountIs: vi.fn(),
            mockCreateAnthropic: vi.fn(() => mockAnthropicProvider),
            mockAnthropicProvider
        };
    });

vi.mock('ai', () => ({
    generateText: mockGenerateText,
    streamText: vi.fn(),
    generateObject: vi.fn(),
    zodSchema: (schema: unknown) => schema,
    tool: (definition: unknown) => definition,
    stepCountIs: mockStepCountIs
}));

vi.mock('@ai-sdk/anthropic', () => ({
    createAnthropic: mockCreateAnthropic
}));

import type { AiToolDefinition, RunAgentRequest } from '../src/index.js';
import { AnthropicAdapter } from '../src/providers/index.js';

const FAKE_LANGUAGE_MODEL = { type: 'fake-anthropic-lm' } as const;
const STOP_MARKER = { kind: 'step-count-marker' } as const;
const USAGE = { inputTokens: 15, outputTokens: 25, totalTokens: 40 };

const statsTool: AiToolDefinition = {
    name: 'get_listing_stats',
    description: 'Returns the stats of one listing.',
    inputSchema: z.object({ listingId: z.string() }),
    execute: async () => ({ output: { views: 42 } })
} as AiToolDefinition;

const buildRequest = (overrides: Partial<RunAgentRequest> = {}): RunAgentRequest => ({
    feature: 'support',
    locale: 'es',
    system: 'You are the Hospeda assistant.',
    messages: [{ role: 'user', content: '¿Cuántas visitas tuve?' }],
    tools: [statsTool],
    maxSteps: 4,
    ...overrides
});

const toolResult = (id: string, listingId: string) => ({
    type: 'tool-result',
    toolCallId: id,
    toolName: 'get_listing_stats',
    input: { listingId },
    output: { views: 42 }
});

beforeEach(() => {
    vi.resetAllMocks();
    mockAnthropicProvider.mockReturnValue(FAKE_LANGUAGE_MODEL);
    mockCreateAnthropic.mockReturnValue(mockAnthropicProvider);
    mockStepCountIs.mockReturnValue(STOP_MARKER);
});

describe('AnthropicAdapter.runAgent', () => {
    it('forwards system, messages, mapped tools and the step cap to generateText', async () => {
        // Arrange
        mockGenerateText.mockResolvedValue({
            text: 'ok',
            finishReason: 'stop',
            steps: [{ finishReason: 'stop', usage: USAGE, content: [{ type: 'text', text: 'ok' }] }]
        });
        const adapter = new AnthropicAdapter({ apiKey: 'k' });

        // Act
        await adapter.runAgent(buildRequest());

        // Assert
        expect(mockStepCountIs).toHaveBeenCalledWith(4);
        const params = mockGenerateText.mock.calls[0]?.[0];
        expect(params.model).toBe(FAKE_LANGUAGE_MODEL);
        expect(params.system).toBe('You are the Hospeda assistant.');
        expect(params.messages).toEqual([{ role: 'user', content: '¿Cuántas visitas tuve?' }]);
        expect(params.stopWhen[0]).toBe(STOP_MARKER);
        expect(Object.keys(params.tools)).toEqual(['get_listing_stats']);
        expect(params.tools.get_listing_stats.description).toBe(
            'Returns the stats of one listing.'
        );
    });

    it('maps two SDK tool calls to two records with per-step usage', async () => {
        // Arrange
        mockGenerateText.mockResolvedValue({
            text: 'Tuviste 84 visitas.',
            finishReason: 'stop',
            steps: [
                {
                    finishReason: 'tool-calls',
                    usage: USAGE,
                    content: [toolResult('a', 'l-1'), toolResult('b', 'l-2')]
                },
                { finishReason: 'stop', usage: USAGE, content: [{ type: 'text', text: 'x' }] }
            ]
        });
        const adapter = new AnthropicAdapter({ apiKey: 'k' });

        // Act
        const result = await adapter.runAgent(buildRequest());

        // Assert
        expect(result.text).toBe('Tuviste 84 visitas.');
        expect(result.provider).toBe('anthropic');
        expect(result.finishReason).toBe('stop');
        expect(result.toolCalls).toHaveLength(2);
        expect(result.toolCalls.map((call) => call.input)).toEqual([
            { listingId: 'l-1' },
            { listingId: 'l-2' }
        ]);
        expect(result.steps).toHaveLength(2);
        expect(result.usage).toEqual({ promptTokens: 30, completionTokens: 50, totalTokens: 80 });
    });

    it('turns a tool-error part into an error record and still resolves', async () => {
        // Arrange
        mockGenerateText.mockResolvedValue({
            text: 'Hubo un problema.',
            finishReason: 'stop',
            steps: [
                {
                    finishReason: 'tool-calls',
                    usage: USAGE,
                    content: [
                        {
                            type: 'tool-error',
                            toolCallId: 'a',
                            toolName: 'get_listing_stats',
                            input: { listingId: 'l-1' },
                            error: new Error('db down')
                        }
                    ]
                },
                { finishReason: 'stop', usage: USAGE, content: [] }
            ]
        });
        const adapter = new AnthropicAdapter({ apiKey: 'k' });

        // Act
        const result = await adapter.runAgent(buildRequest());

        // Assert
        expect(result.toolCalls[0]).toMatchObject({ status: 'error', error: 'db down' });
    });

    it('reports max-steps when the loop ends on a tool step at the cap', async () => {
        // Arrange
        const toolStep = {
            finishReason: 'tool-calls',
            usage: USAGE,
            content: [toolResult('a', 'l-1')]
        };
        mockGenerateText.mockResolvedValue({
            text: '',
            finishReason: 'tool-calls',
            steps: [toolStep, toolStep]
        });
        const adapter = new AnthropicAdapter({ apiKey: 'k' });

        // Act
        const result = await adapter.runAgent(buildRequest({ maxSteps: 2 }));

        // Assert
        expect(result.finishReason).toBe('max-steps');
    });
});
