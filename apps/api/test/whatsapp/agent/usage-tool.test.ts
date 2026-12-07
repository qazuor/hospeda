import type { WhatsAppUsage } from '@repo/schemas';
import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';
import { buildAgentTools } from '../../../src/whatsapp/agent/tool-adapter';
import {
    buildWhatsAppUsageTool,
    type ReadWhatsAppUsage,
    WHATSAPP_USAGE_TOOL_NAME
} from '../../../src/whatsapp/agent/usage-tool';

const NOW = new Date('2026-12-05T12:00:00Z');
const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';

/** Trial of 50, 40 used, ending at the START of 07/01/2027 Argentina (exclusive end). */
const TRIAL_USAGE: WhatsAppUsage = {
    count: 40,
    limit: 50,
    remaining: 10,
    period: { kind: 'trial_period', endsAt: '2027-01-07T03:00:00.000Z' },
    terms: [
        {
            id: 'trial:accommodation',
            kind: 'trial',
            limit: 50,
            used: 40,
            remaining: 10,
            windowEndsAt: '2027-01-07T03:00:00.000Z',
            sources: [{ sourceKind: 'TRIAL', vertical: 'accommodation', name: 'Básico', limit: 50 }]
        }
    ]
} as WhatsAppUsage;

function reader(usage: WhatsAppUsage): ReadWhatsAppUsage {
    return vi.fn(async () => ({ hasAccess: true, addonAvailable: false, usage }));
}

async function run(readUsage: ReadWhatsAppUsage) {
    const tool = buildWhatsAppUsageTool({ userId: USER_ID, now: () => NOW, readUsage });
    return tool.execute({ input: {} } as never);
}

describe('get_whatsapp_usage tool', () => {
    it('answers used, remaining, limit and the trial end date as the panel shows it', async () => {
        // Arrange
        const readUsage = reader(TRIAL_USAGE);

        // Act
        const { output } = await run(readUsage);

        // Assert
        expect(readUsage).toHaveBeenCalledWith({ userId: USER_ID, now: NOW });
        expect(output).toMatchObject({
            status: 'ok',
            used: 40,
            limit: 50,
            remaining: 10,
            periodType: 'free_trial',
            periodLastDay: '06/01/2027',
            terms: [{ type: 'free_trial', used: 40, remaining: 10, lastDay: '06/01/2027' }]
        });
    });

    it('tells a monthly plan allowance apart from a free trial', async () => {
        // Arrange
        const monthly = {
            count: 3,
            limit: 400,
            remaining: 397,
            period: { kind: 'calendar_month', endsAt: '2027-01-01T03:00:00.000Z' },
            terms: [
                {
                    id: 'monthly',
                    kind: 'monthly',
                    limit: 400,
                    used: 3,
                    remaining: 397,
                    windowEndsAt: '2027-01-01T03:00:00.000Z',
                    sources: []
                }
            ]
        } as WhatsAppUsage;

        // Act
        const { output } = await run(reader(monthly));

        // Assert
        expect(output).toMatchObject({
            periodType: 'monthly_plan',
            periodLastDay: '31/12/2026',
            terms: [{ type: 'monthly_plan' }]
        });
    });

    it('states that the limit never charges and the end date is not a charge date', async () => {
        // Act
        const { output } = await run(reader(TRIAL_USAGE));

        // Assert
        const note = (output as { note: string }).note;
        expect(note).toContain('never charges anything');
        expect(note).toContain('NOT a charge date');
        expect(note).toContain('not an extra one');
    });

    it('answers an error as data instead of throwing when the usage cannot be read', async () => {
        // Arrange
        const failing: ReadWhatsAppUsage = vi.fn(async () => {
            throw new Error('db down');
        });

        // Act
        const { output } = await run(failing);

        // Assert
        expect(output).toMatchObject({ status: 'error', code: 'SERVICE_UNAVAILABLE' });
    });

    it('is offered by buildAgentTools next to the registry tools, bound to the actor', async () => {
        // Arrange
        const actor = {
            id: USER_ID,
            roles: ['HOST'],
            permissions: Object.values(PermissionEnum),
            emailVerified: true
        } as unknown as Actor;
        const readUsage = reader(TRIAL_USAGE);

        // Act
        const tools = buildAgentTools({
            actor,
            context: buildWhatsAppToolContext({ locale: 'es' }),
            now: () => NOW,
            definitions: [],
            reply: { toE164: '+5493442123456', inboundId: 'in-1' },
            readUsage
        });
        const tool = tools.find((t) => t.name === WHATSAPP_USAGE_TOOL_NAME);
        await tool?.execute({ input: {} } as never);

        // Assert
        expect(tool).toBeDefined();
        expect(readUsage).toHaveBeenCalledWith({ userId: USER_ID, now: NOW });
    });
});
