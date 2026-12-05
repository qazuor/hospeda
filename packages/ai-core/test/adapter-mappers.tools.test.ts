import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AiToolDefinition } from '../src/index.js';
import {
    fromSdkSteps,
    resolveAgentFinishReason,
    toSdkTools
} from '../src/providers/adapter-mappers.js';

/**
 * Unit tests for the tool-calling mappers shared by the Vercel adapters
 * (HOS-2185 T-003). They run against the REAL `ai` module so a change in the
 * SDK's `tool()` / `zodSchema()` surface fails here.
 */

const statsTool = (execute: AiToolDefinition<{ listingId: string }>['execute']): AiToolDefinition =>
    ({
        name: 'get_listing_stats',
        description: 'Returns the stats of one listing.',
        inputSchema: z.object({ listingId: z.string() }),
        execute
    }) as AiToolDefinition;

const SDK_USAGE = { inputTokens: 15, outputTokens: 25, totalTokens: 40 };

describe('toSdkTools', () => {
    it('keys each tool by name and keeps its description', () => {
        // Arrange
        const tools = [statsTool(async () => ({ output: 1 }))];

        // Act
        const sdkTools = toSdkTools({ tools });

        // Assert
        expect(Object.keys(sdkTools)).toEqual(['get_listing_stats']);
        expect(sdkTools.get_listing_stats?.description).toBe('Returns the stats of one listing.');
        expect(sdkTools.get_listing_stats?.inputSchema).toBeDefined();
    });

    it('runs the caller execute with { input } and returns its output', async () => {
        // Arrange
        const execute = vi.fn(async () => ({ output: { views: 42 } }));
        const sdkTools = toSdkTools({ tools: [statsTool(execute)] });

        // Act
        const output = await sdkTools.get_listing_stats?.execute?.(
            { listingId: 'l-1' },
            { toolCallId: 'c-1', messages: [] }
        );

        // Assert
        expect(execute).toHaveBeenCalledWith({ input: { listingId: 'l-1' } });
        expect(output).toEqual({ views: 42 });
    });

    it('rethrows an execute error as a model-safe error, keeping the original as cause', async () => {
        // Arrange
        const sdkTools = toSdkTools({
            tools: [
                statsTool(async () => {
                    throw new Error('db down');
                })
            ]
        });

        // Act
        const run = sdkTools.get_listing_stats?.execute?.(
            { listingId: 'l-1' },
            { toolCallId: 'c-1', messages: [] }
        );

        // Assert
        await expect(run).rejects.toThrow('Tool get_listing_stats failed');
        await expect(run).rejects.not.toThrow('db down');
        await expect(run).rejects.toMatchObject({
            cause: expect.objectContaining({ message: 'db down' })
        });
    });

    it('rejects two tools with the same name', () => {
        // Arrange
        const tool = statsTool(async () => ({ output: 1 }));

        // Act
        const build = () => toSdkTools({ tools: [tool, tool] });

        // Assert
        expect(build).toThrow(/duplicate tool name/i);
    });
});

describe('fromSdkSteps', () => {
    it('maps tool results and errors to records and per-step usage', () => {
        // Arrange
        const steps = [
            {
                finishReason: 'tool-calls',
                usage: SDK_USAGE,
                content: [
                    {
                        type: 'tool-call',
                        toolCallId: 'a',
                        toolName: 'get_listing_stats',
                        input: { listingId: 'l-1' }
                    },
                    {
                        type: 'tool-result',
                        toolCallId: 'a',
                        toolName: 'get_listing_stats',
                        input: { listingId: 'l-1' },
                        output: { views: 1 }
                    },
                    {
                        type: 'tool-call',
                        toolCallId: 'b',
                        toolName: 'get_listing_stats',
                        input: { listingId: 'l-2' }
                    },
                    {
                        type: 'tool-error',
                        toolCallId: 'b',
                        toolName: 'get_listing_stats',
                        input: { listingId: 'l-2' },
                        error: new Error('db down')
                    }
                ]
            },
            {
                finishReason: 'stop',
                usage: { inputTokens: 5, outputTokens: undefined, totalTokens: 5 },
                content: [{ type: 'text', text: 'listo' }]
            }
        ];

        // Act
        const result = fromSdkSteps({ steps });

        // Assert
        expect(result.toolCalls).toEqual([
            {
                stepIndex: 0,
                toolName: 'get_listing_stats',
                input: { listingId: 'l-1' },
                status: 'success',
                output: { views: 1 }
            },
            {
                stepIndex: 0,
                toolName: 'get_listing_stats',
                input: { listingId: 'l-2' },
                status: 'error',
                error: 'db down'
            }
        ]);
        expect(result.steps).toEqual([
            {
                stepIndex: 0,
                finishReason: 'tool-calls',
                usage: { promptTokens: 15, completionTokens: 25, totalTokens: 40 }
            },
            {
                stepIndex: 1,
                finishReason: 'stop',
                usage: { promptTokens: 5, completionTokens: 0, totalTokens: 5 }
            }
        ]);
        expect(result.usage).toEqual({ promptTokens: 20, completionTokens: 25, totalTokens: 45 });
    });

    it('stringifies a non-Error tool-error value', () => {
        // Arrange
        const steps = [
            {
                finishReason: 'tool-calls',
                usage: SDK_USAGE,
                content: [
                    { type: 'tool-error', toolCallId: 'a', toolName: 'x', input: {}, error: 'boom' }
                ]
            }
        ];

        // Act
        const result = fromSdkSteps({ steps });

        // Assert
        expect(result.toolCalls[0]).toMatchObject({ status: 'error', error: 'boom' });
    });
});

describe('resolveAgentFinishReason', () => {
    it('reports max-steps when the last step still wanted tools at the cap', () => {
        expect(
            resolveAgentFinishReason({ finishReason: 'tool-calls', stepCount: 3, maxSteps: 3 })
        ).toBe('max-steps');
    });

    it('passes the SDK reason through otherwise', () => {
        expect(resolveAgentFinishReason({ finishReason: 'stop', stepCount: 3, maxSteps: 3 })).toBe(
            'stop'
        );
        expect(
            resolveAgentFinishReason({ finishReason: 'tool-calls', stepCount: 2, maxSteps: 3 })
        ).toBe('tool-calls');
    });
});
