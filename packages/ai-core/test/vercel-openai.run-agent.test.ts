/**
 * Unit tests for `OpenAiAdapter.runAgent` (HOS-2185 T-004).
 *
 * The `ai` module is mocked: `tool` is an identity and `stepCountIs` returns a
 * marker, so the test sees exactly what reaches `generateText`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const sdk = vi.hoisted(() => ({
    generateText: vi.fn(),
    stepCountIs: vi.fn(),
    createOpenAI: vi.fn()
}));

vi.mock('ai', () => ({
    generateText: sdk.generateText,
    streamText: vi.fn(),
    generateObject: vi.fn(),
    zodSchema: (schema: unknown) => schema,
    tool: (definition: unknown) => definition,
    stepCountIs: sdk.stepCountIs
}));
vi.mock('@ai-sdk/openai', () => ({ createOpenAI: sdk.createOpenAI }));

import type { AiToolDefinition, RunAgentRequest } from '../src/index.js';
import { OpenAiAdapter } from '../src/providers/vercel-openai.adapter.js';

const STOP_MARKER = { kind: 'step-count-marker' } as const;
const USAGE = { inputTokens: 15, outputTokens: 25, totalTokens: 40 };

const statsTool = {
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
    maxSteps: 3,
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
    const model = vi.fn((modelId: string) => ({ modelId }));
    Object.assign(model, { chat: vi.fn((modelId: string) => ({ modelId })) });
    sdk.createOpenAI.mockReturnValue(model);
    sdk.stepCountIs.mockReturnValue(STOP_MARKER);
    sdk.generateText.mockResolvedValue({
        text: 'ok',
        finishReason: 'stop',
        steps: [{ finishReason: 'stop', usage: USAGE, content: [{ type: 'text', text: 'ok' }] }]
    });
});

describe('OpenAiAdapter.runAgent', () => {
    it('forwards system, messages, mapped tools and the step cap, with SDK retries off', async () => {
        // Arrange
        const adapter = new OpenAiAdapter({ apiKey: 'k' });

        // Act
        await adapter.runAgent(buildRequest());

        // Assert
        expect(sdk.stepCountIs).toHaveBeenCalledWith(3);
        const params = sdk.generateText.mock.calls[0]?.[0];
        expect(params.system).toBe('You are the Hospeda assistant.');
        expect(params.messages).toEqual([{ role: 'user', content: '¿Cuántas visitas tuve?' }]);
        expect(params.stopWhen[0]).toBe(STOP_MARKER);
        expect(Object.keys(params.tools)).toEqual(['get_listing_stats']);
        expect(params.maxRetries).toBe(0);
        expect(params).not.toHaveProperty('providerOptions');
    });

    it('maps SDK steps to tool-call records and per-step usage', async () => {
        // Arrange
        sdk.generateText.mockResolvedValue({
            text: 'Tuviste 84 visitas.',
            finishReason: 'stop',
            steps: [
                {
                    finishReason: 'tool-calls',
                    usage: USAGE,
                    content: [toolResult('a', 'l-1'), toolResult('b', 'l-2')]
                },
                { finishReason: 'stop', usage: USAGE, content: [] }
            ]
        });
        const adapter = new OpenAiAdapter({ apiKey: 'k' });

        // Act
        const result = await adapter.runAgent(buildRequest());

        // Assert
        expect(result.provider).toBe('openai');
        expect(result.text).toBe('Tuviste 84 visitas.');
        expect(result.toolCalls).toHaveLength(2);
        expect(result.steps.map((step) => step.finishReason)).toEqual(['tool-calls', 'stop']);
        expect(result.usage).toEqual({ promptTokens: 30, completionTokens: 50, totalTokens: 80 });
    });

    it('applies the configured reasoning effort', async () => {
        // Arrange
        const adapter = new OpenAiAdapter({ apiKey: 'k' });

        // Act
        await adapter.runAgent(buildRequest({ params: { reasoningEffort: 'low' } }));

        // Assert
        expect(sdk.generateText.mock.calls[0]?.[0]).toMatchObject({
            providerOptions: { openai: { reasoningEffort: 'low' } }
        });
    });

    it('reports max-steps when the loop ends on a tool step at the cap', async () => {
        // Arrange
        const toolStep = {
            finishReason: 'tool-calls',
            usage: USAGE,
            content: [toolResult('a', 'l-1')]
        };
        sdk.generateText.mockResolvedValue({
            text: '',
            finishReason: 'tool-calls',
            steps: [toolStep, toolStep, toolStep]
        });
        const adapter = new OpenAiAdapter({ apiKey: 'k' });

        // Act
        const result = await adapter.runAgent(buildRequest());

        // Assert
        expect(result.finishReason).toBe('max-steps');
    });

    it('wires onStep to onStepFinish and shouldStop to a stop condition', async () => {
        // Arrange
        const onStep = vi.fn(async () => undefined);
        const shouldStop = vi.fn(async () => true);
        const adapter = new OpenAiAdapter({ apiKey: 'k' });
        await adapter.runAgent(buildRequest({ onStep, shouldStop }));
        const params = sdk.generateText.mock.calls[0]?.[0];

        // Act
        await params.onStepFinish({ finishReason: 'tool-calls', usage: USAGE });
        await params.onStepFinish({ finishReason: 'stop', usage: USAGE });
        const stop = await params.stopWhen[1]({ steps: [{}, {}] });

        // Assert
        expect(onStep).toHaveBeenCalledTimes(2);
        expect(onStep).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                stepIndex: 1,
                provider: 'openai',
                finishReason: 'stop',
                usage: { promptTokens: 15, completionTokens: 25, totalTokens: 40 }
            })
        );
        expect(shouldStop).toHaveBeenCalledWith({ stepsCompleted: 2 });
        expect(stop).toBe(true);
    });

    it('never stops early when no shouldStop is given', async () => {
        // Arrange
        const adapter = new OpenAiAdapter({ apiKey: 'k' });
        await adapter.runAgent(buildRequest());
        const params = sdk.generateText.mock.calls[0]?.[0];

        // Act / Assert
        expect(await params.stopWhen[1]({ steps: [{}] })).toBe(false);
        await expect(
            params.onStepFinish({ finishReason: 'stop', usage: USAGE })
        ).resolves.toBeUndefined();
    });
});
