import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { executeRunAgent } from '../src/capabilities/index.js';
import { AiCeilingHitError } from '../src/engine/errors.js';
import type { AiToolDefinition } from '../src/index.js';
import { StubProvider } from '../src/providers/index.js';

/**
 * Per-step usage recording and ceiling enforcement of the `run-agent`
 * capability (HOS-2185 T-006, AC-12, AC-13).
 */

const NOW = new Date('2026-12-05T12:00:00.000Z');

const statsTool = {
    name: 'get_listing_stats',
    description: 'Returns the stats of one listing.',
    inputSchema: z.object({ listingId: z.string() }),
    execute: async () => ({ output: { views: 42 } })
} as AiToolDefinition;

const THREE_STEP_SCRIPT = [
    { toolCalls: [{ name: 'get_listing_stats', input: { listingId: 'a' } }] },
    { toolCalls: [{ name: 'get_listing_stats', input: { listingId: 'b' } }] },
    { text: 'Listo.' }
] as const;

const buildMetering = (overrides: Record<string, unknown> = {}) => ({
    stepFeature: 'whatsapp_assistant_step' as const,
    now: () => NOW,
    recordUsage: vi.fn(async () => ({}) as never),
    checkCeiling: vi.fn(async () => undefined),
    ...overrides
});

const buildRequest = (metering: ReturnType<typeof buildMetering>) => ({
    feature: 'support' as const,
    locale: 'es' as const,
    userId: 'user-1',
    system: 'You are the Hospeda assistant.',
    messages: [{ role: 'user' as const, content: '¿Cuántas visitas tuve?' }],
    tools: [statsTool],
    maxSteps: 5,
    metering
});

describe('executeRunAgent metering', () => {
    it('should record exactly one usage row per model step with the step feature', async () => {
        // Arrange
        const metering = buildMetering();
        const provider = new StubProvider({ agentScript: THREE_STEP_SCRIPT });

        // Act
        const result = await executeRunAgent({ provider, request: buildRequest(metering) });

        // Assert
        expect(result.blocked).toBe(false);
        if (result.blocked) return;
        expect(result.outcome).toBe('completed');
        expect(metering.recordUsage).toHaveBeenCalledTimes(3);
        for (const [call] of metering.recordUsage.mock.calls as unknown as [
            Record<string, unknown>
        ][]) {
            expect(call).toMatchObject({
                userId: 'user-1',
                feature: 'whatsapp_assistant_step',
                provider: 'stub',
                status: 'success'
            });
        }
    });

    it('should stop with ceiling_reached and run no further model step when the ceiling is hit', async () => {
        // Arrange
        const metering = buildMetering({
            checkCeiling: vi.fn(async () => {
                throw new AiCeilingHitError({
                    scope: 'global',
                    spentMicroUsd: 10,
                    ceilingMicroUsd: 10
                });
            })
        });
        const provider = new StubProvider({ agentScript: THREE_STEP_SCRIPT });

        // Act
        const result = await executeRunAgent({ provider, request: buildRequest(metering) });

        // Assert
        expect(result.blocked).toBe(false);
        if (result.blocked) return;
        expect(result.outcome).toBe('ceiling_reached');
        expect(result.steps).toHaveLength(1);
        expect(metering.recordUsage).toHaveBeenCalledTimes(1);
        expect(metering.checkCeiling).toHaveBeenCalledWith({
            feature: 'whatsapp_assistant_step',
            now: NOW
        });
    });

    it('should log a recordUsage failure and complete the run', async () => {
        // Arrange
        const failure = new Error('db down');
        const onRecordError = vi.fn();
        const metering = buildMetering({
            recordUsage: vi.fn(async () => {
                throw failure;
            }),
            onRecordError
        });
        const provider = new StubProvider({ agentScript: THREE_STEP_SCRIPT });

        // Act
        const result = await executeRunAgent({ provider, request: buildRequest(metering) });

        // Assert
        expect(result.blocked).toBe(false);
        if (result.blocked) return;
        expect(result.outcome).toBe('completed');
        expect(result.text).toBe('Listo.');
        expect(onRecordError).toHaveBeenCalledTimes(3);
        expect(onRecordError).toHaveBeenCalledWith({ error: failure, stepIndex: 0 });
    });

    it('should not meter when no metering options are given', async () => {
        // Arrange
        const provider = new StubProvider({ agentScript: THREE_STEP_SCRIPT });
        const { metering: _metering, ...request } = buildRequest(buildMetering());

        // Act
        const result = await executeRunAgent({ provider, request });

        // Assert
        expect(result.blocked).toBe(false);
        if (result.blocked) return;
        expect(result.outcome).toBe('completed');
        expect(result.steps).toHaveLength(3);
    });
});
