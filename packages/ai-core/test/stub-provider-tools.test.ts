import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AiToolDefinition, RunAgentRequest } from '../src/index.js';
import { StubProvider } from '../src/providers/index.js';

/**
 * Unit tests for the scripted `StubProvider.runAgent` (HOS-2185 T-002, AC-13).
 *
 * The stub replays a script of model steps so the WhatsApp agent can be tested
 * without a real model: tool-call steps run the caller's `execute`, a text step
 * ends the loop, and `maxSteps` caps it.
 */

const STATS_OUTPUT = { views: 42, inquiries: 3 } as const;

const buildStatsTool = (
    execute: AiToolDefinition<{ listingId: string }>['execute'] = async () => ({
        output: STATS_OUTPUT
    })
): AiToolDefinition<{ listingId: string }> => ({
    name: 'get_listing_stats',
    description: 'Returns the stats of one listing.',
    inputSchema: z.object({ listingId: z.string() }),
    execute
});

const buildRequest = (overrides: Partial<RunAgentRequest> = {}): RunAgentRequest => ({
    feature: 'support',
    locale: 'es',
    system: 'You are the Hospeda assistant.',
    messages: [{ role: 'user', content: '¿Cuántas visitas tuvo mi alojamiento?' }],
    tools: [buildStatsTool() as AiToolDefinition],
    maxSteps: 5,
    ...overrides
});

describe('StubProvider.runAgent (scripted tool calls)', () => {
    it('runs a scripted tool call once and returns the final text', async () => {
        // Arrange
        const execute = vi.fn(async () => ({ output: STATS_OUTPUT }));
        const provider = new StubProvider({
            agentScript: [
                { toolCalls: [{ name: 'get_listing_stats', input: { listingId: 'l-1' } }] },
                { text: 'Tu alojamiento tuvo 42 visitas.' }
            ]
        });

        // Act
        const result = await provider.runAgent(
            buildRequest({ tools: [buildStatsTool(execute) as AiToolDefinition] })
        );

        // Assert
        expect(execute).toHaveBeenCalledTimes(1);
        expect(result.text).toBe('Tu alojamiento tuvo 42 visitas.');
        expect(result.finishReason).toBe('stop');
        expect(result.provider).toBe('stub');
        expect(result.toolCalls).toEqual([
            {
                stepIndex: 0,
                toolName: 'get_listing_stats',
                input: { listingId: 'l-1' },
                status: 'success',
                output: STATS_OUTPUT
            }
        ]);
        expect(result.steps.map((step) => step.finishReason)).toEqual(['tool-calls', 'stop']);
        expect(result.usage).toEqual({ promptTokens: 20, completionTokens: 40, totalTokens: 60 });
    });

    it('stops at maxSteps and reports max-steps when the script is longer', async () => {
        // Arrange
        const execute = vi.fn(async () => ({ output: STATS_OUTPUT }));
        const call = { toolCalls: [{ name: 'get_listing_stats', input: { listingId: 'l-1' } }] };
        const provider = new StubProvider({
            agentScript: [call, call, call, { text: 'never reached' }]
        });

        // Act
        const result = await provider.runAgent(
            buildRequest({ tools: [buildStatsTool(execute) as AiToolDefinition], maxSteps: 2 })
        );

        // Assert
        expect(result.finishReason).toBe('max-steps');
        expect(result.text).toBe('');
        expect(result.steps).toHaveLength(2);
        expect(execute).toHaveBeenCalledTimes(2);
    });

    it('records an unknown tool as an error call without throwing', async () => {
        // Arrange
        const provider = new StubProvider({
            agentScript: [
                { toolCalls: [{ name: 'delete_everything', input: {} }] },
                { text: 'No puedo hacer eso.' }
            ]
        });

        // Act
        const result = await provider.runAgent(buildRequest());

        // Assert
        expect(result.text).toBe('No puedo hacer eso.');
        expect(result.toolCalls).toHaveLength(1);
        expect(result.toolCalls[0]).toMatchObject({
            stepIndex: 0,
            toolName: 'delete_everything',
            status: 'error'
        });
        expect(result.toolCalls[0]?.status === 'error' && result.toolCalls[0].error).toMatch(
            /unknown tool/i
        );
    });

    it('passes the scripted input to execute verbatim', async () => {
        // Arrange
        const execute = vi.fn(async () => ({ output: STATS_OUTPUT }));
        const provider = new StubProvider({
            agentScript: [
                { toolCalls: [{ name: 'get_listing_stats', input: { listingId: 'abc-123' } }] },
                { text: 'ok' }
            ]
        });

        // Act
        await provider.runAgent(
            buildRequest({ tools: [buildStatsTool(execute) as AiToolDefinition] })
        );

        // Assert
        expect(execute).toHaveBeenCalledWith({ input: { listingId: 'abc-123' } });
    });

    it('records a throwing execute as an error call without rethrowing', async () => {
        // Arrange
        const provider = new StubProvider({
            agentScript: [
                { toolCalls: [{ name: 'get_listing_stats', input: { listingId: 'l-1' } }] },
                { text: 'Hubo un problema.' }
            ]
        });
        const failing = buildStatsTool(async () => {
            throw new Error('db down');
        });

        // Act
        const result = await provider.runAgent(
            buildRequest({ tools: [failing as AiToolDefinition] })
        );

        // Assert
        expect(result.text).toBe('Hubo un problema.');
        expect(result.toolCalls[0]).toMatchObject({
            status: 'error',
            error: 'Tool get_listing_stats failed'
        });
        expect(JSON.stringify(result)).not.toContain('db down');
    });

    it('records input that fails the tool schema as an error call', async () => {
        // Arrange
        const execute = vi.fn(async () => ({ output: STATS_OUTPUT }));
        const provider = new StubProvider({
            agentScript: [
                { toolCalls: [{ name: 'get_listing_stats', input: { listingId: 7 } }] },
                { text: 'ok' }
            ]
        });

        // Act
        const result = await provider.runAgent(
            buildRequest({ tools: [buildStatsTool(execute) as AiToolDefinition] })
        );

        // Assert
        expect(execute).not.toHaveBeenCalled();
        expect(result.toolCalls[0]).toMatchObject({ status: 'error' });
    });

    it('echoes the last message as a single text step when no script is given', async () => {
        // Arrange
        const provider = new StubProvider();

        // Act
        const result = await provider.runAgent(buildRequest());

        // Assert
        expect(result.text).toBe('[stub:support] ¿Cuántas visitas tuvo mi alojamiento?');
        expect(result.toolCalls).toEqual([]);
        expect(result.steps).toHaveLength(1);
        expect(result.finishReason).toBe('stop');
    });
});
