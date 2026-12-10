/**
 * HOS-2371 — `get_owner_summary` free periods: the input rules, the `range`
 * block, what follows the range (views, new reviews) and what must not
 * (inquiries, unanswered, favorites). Same harness and mocks as
 * `get-owner-summary.test.ts`; "today" is 2026-11-18 (Argentina).
 *
 * @module test/mcp/tools/summary/get-owner-summary.range
 */

import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { entityViewService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
    actorFor,
    addListing,
    arrangeWorld,
    context,
    emptyWorld,
    mocks,
    OWNER_ID,
    resetMocks,
    totalCalls,
    unanswered,
    type World
} from './owner-summary.harness';

vi.mock('../../../../src/utils/listing-access/user-gate', () => ({
    enforceUserGate: mocks.enforceGate,
    readEffectiveKeys: mocks.effectiveKeys
}));
vi.mock('../../../../src/mcp/tools/review/owner-review-reader', () => ({
    readOwnerListingReviews: mocks.ownerReviews
}));
vi.mock('../../../../src/mcp/tools/summary/owner-summary-readers', () => ({
    countAccommodationFavorites: mocks.favorites,
    readOpenFixRequestListings: mocks.fixRequests
}));
vi.mock('../../../../src/mcp/tools/inquiry/inquiry-readers', () => ({
    readOwnerAccommodationIds: mocks.ownerAccommodationIds,
    readInquiryListContext: mocks.inquiryListContext
}));
vi.mock('../../../../src/services/listing-publication/listing-publish-completeness-batch', () => ({
    evaluateListingsPublishCompleteness: mocks.completeness
}));

import { buildToolInputJsonSchema } from '../../../../src/lib/mcp/bind-tool';
import {
    MCP_RESULT_MAX_CHARS,
    measureResultChars
} from '../../../../src/mcp/tools/response-budget';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import {
    GetOwnerSummaryInputSchema,
    getOwnerSummaryTool
} from '../../../../src/mcp/tools/summary/get-owner-summary';
import type { VerticalMetrics } from '../../../../src/mcp/tools/summary/owner-summary-types';
import { injectClock } from '../../../../src/utils/clock';
import { validateApiEnv } from '../../../../src/utils/env';
import { buildWhatsAppToolContext } from '../../../../src/whatsapp/agent/channel-context';
import { buildAgentTools } from '../../../../src/whatsapp/agent/tool-adapter';

const NOW = new Date('2026-11-18T12:00:00.000Z');

let world: World;

/** Runs the tool; returns the whole outcome. */
function run(input: Record<string, unknown>) {
    return runTool({
        definition: getOwnerSummaryTool,
        actor: actorFor(OWNER_ID),
        input,
        context
    });
}

/** Runs the tool and returns its data, failing the test on a refusal. */
async function summary(input: Record<string, unknown> = {}) {
    const outcome = await run(input);
    if (!outcome.ok) {
        throw new Error(`summary refused: ${outcome.failure.message}`);
    }
    return outcome.data;
}

describe('get_owner_summary — free periods (HOS-2371)', () => {
    beforeAll(() => {
        validateApiEnv();
        injectClock({ clock: { now: () => NOW } });
    });

    beforeEach(() => {
        world = emptyWorld();
        arrangeWorld(world);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        resetMocks();
    });

    describe('input', () => {
        const accepts = (input: unknown) => GetOwnerSummaryInputSchema.safeParse(input).success;

        it('accepts none, or exactly one of period, days and preset', () => {
            // Act / Assert
            expect(accepts({})).toBe(true);
            expect(accepts({ period: '7d' })).toBe(true);
            expect(accepts({ days: 15 })).toBe(true);
            expect(accepts({ days: 1 })).toBe(true);
            expect(accepts({ days: 90 })).toBe(true);
            expect(accepts({ preset: 'this_month' })).toBe(true);
            expect(accepts({ preset: 'previous_month' })).toBe(true);
        });

        it('rejects days outside 1..90 or not whole (AC-4)', () => {
            // Act / Assert
            expect(accepts({ days: 0 })).toBe(false);
            expect(accepts({ days: 91 })).toBe(false);
            expect(accepts({ days: 1.5 })).toBe(false);
            expect(accepts({ days: '15' })).toBe(false);
        });

        it('rejects any two of the three together (AC-5)', () => {
            // Act / Assert
            expect(accepts({ period: '7d', days: 7 })).toBe(false);
            expect(accepts({ period: '7d', preset: 'this_month' })).toBe(false);
            expect(accepts({ days: 7, preset: 'this_month' })).toBe(false);
            expect(accepts({ period: '30d', days: 7, preset: 'this_month' })).toBe(false);
        });

        it('rejects unknown fields and unknown presets', () => {
            // Act / Assert
            expect(accepts({ from: '2026-11-01' })).toBe(false);
            expect(accepts({ preset: 'last_year' })).toBe(false);
            expect(accepts({ period: '90d' })).toBe(false);
        });

        it('tells the user the maximum when days is too big (AC-4)', async () => {
            // Act
            const outcome = await run({ days: 91 });

            // Assert
            expect(outcome.ok).toBe(false);
            expect(JSON.stringify(outcome)).toContain('90');
        });

        it('tells the user that only one goes when two are sent (AC-5)', async () => {
            // Act
            const outcome = await run({ period: '7d', days: 7 });

            // Assert
            expect(outcome.ok).toBe(false);
            expect(JSON.stringify(outcome)).toContain('Send only one of period, days and preset');
        });

        it('stays one flat object in the JSON schema, with the three optional fields (AC-15)', () => {
            // Act
            const schema = buildToolInputJsonSchema({ definition: getOwnerSummaryTool });

            // Assert
            expect(schema.type).toBe('object');
            expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
                'days',
                'period',
                'preset'
            ]);
            expect(schema.required ?? []).toEqual([]);
            expect(schema).not.toHaveProperty('oneOf');
            expect(schema).not.toHaveProperty('anyOf');
        });

        it('reaches the WhatsApp agent with the same schema, no adapter change (AC-15)', () => {
            // Arrange
            const actor = {
                id: OWNER_ID,
                roles: ['HOST'],
                permissions: Object.values(PermissionEnum),
                emailVerified: true
            } as unknown as Actor;

            // Act
            const tools = buildAgentTools({
                reply: { toE164: '+5493442123456', inboundId: 'in-1' },
                send: vi.fn(),
                actor,
                context: buildWhatsAppToolContext({ locale: 'es' })
            });
            const adapted = tools.find((tool) => tool.name === 'get_owner_summary');

            // Assert
            // The agent is shown ONE `range` field (a model fills all three exclusive fields);
            // the MCP schema keeps the three.
            const agentJson = z.toJSONSchema(adapted!.inputSchema, { io: 'input' }) as {
                properties: Record<string, unknown>;
            };
            const mcpJson = z.toJSONSchema(getOwnerSummaryTool.inputSchema, { io: 'input' }) as {
                properties: Record<string, unknown>;
            };
            expect(Object.keys(agentJson.properties)).toEqual(['range']);
            expect(Object.keys(mcpJson.properties)).toEqual(['period', 'days', 'preset']);
        });

        it('says in the description which metrics follow the range (AC-10)', () => {
            // Act / Assert
            expect(getOwnerSummaryTool.description).toContain(
                'Only "views" and "newReviews" follow the range'
            );
            expect(getOwnerSummaryTool.description).toContain('"range"');
        });
    });

    describe('range block', () => {
        it('is the last 30 days by default, label 30d (AC-6)', async () => {
            // Arrange
            addListing(world, { vertical: VerticalEnum.VENUE });

            // Act
            const result = await summary();

            // Assert
            expect(result.range).toEqual({
                from: '2026-10-20',
                to: '2026-11-18',
                days: 30,
                label: '30d',
                timezone: 'America/Argentina/Buenos_Aires',
                coversToday: true
            });
            expect(result.metrics.venue).toMatchObject({ period: '30d' });
        });

        it('keeps period 7d in the entry and the label (AC-7)', async () => {
            // Arrange
            addListing(world, { vertical: VerticalEnum.VENUE });

            // Act
            const result = await summary({ period: '7d' });

            // Assert
            expect(result.range).toMatchObject({
                from: '2026-11-12',
                to: '2026-11-18',
                days: 7,
                label: '7d'
            });
            expect(result.metrics.venue).toMatchObject({ period: '7d' });
        });

        it('reads exactly the days asked for, with period "custom" in the entry (AC-1)', async () => {
            // Arrange
            addListing(world, { vertical: VerticalEnum.VENUE });

            // Act
            const result = await summary({ days: 15 });

            // Assert
            expect(result.range).toMatchObject({
                from: '2026-11-04',
                to: '2026-11-18',
                days: 15,
                label: 'last_N_days',
                coversToday: true
            });
            expect(result.metrics.venue).toMatchObject({ period: 'custom', views: 5 });
            expect(entityViewService.getStatsForOwnListingsInRange).toHaveBeenCalledWith(
                expect.objectContaining({
                    entityType: 'VENUE',
                    from: '2026-11-04',
                    to: '2026-11-18',
                    now: NOW
                })
            );
            expect(mocks.ownerReviews.mock.calls[0]?.[0].filters).toEqual({
                since: new Date('2026-11-04T03:00:00.000Z'),
                before: new Date('2026-11-19T03:00:00.000Z')
            });
        });

        it('previous_month is the whole of October and does not cover today (AC-2)', async () => {
            // Arrange
            addListing(world, { vertical: VerticalEnum.VENUE });

            // Act
            const result = await summary({ preset: 'previous_month' });

            // Assert
            expect(result.range).toMatchObject({
                from: '2026-10-01',
                to: '2026-10-31',
                days: 31,
                label: 'previous_month',
                coversToday: false
            });
            expect(mocks.ownerReviews.mock.calls[0]?.[0].filters).toEqual({
                since: new Date('2026-10-01T03:00:00.000Z'),
                before: new Date('2026-11-01T03:00:00.000Z')
            });
        });

        it('this_month is day 1 up to today (AC-3)', async () => {
            // Arrange
            addListing(world, { vertical: VerticalEnum.EXPERIENCE });

            // Act
            const result = await summary({ preset: 'this_month' });

            // Assert
            expect(result.range).toMatchObject({
                from: '2026-11-01',
                to: '2026-11-18',
                days: 18,
                label: 'this_month',
                coversToday: true
            });
        });

        it('is the same for every vertical and present even without listings', async () => {
            // Act
            const result = await summary({ days: 7 });

            // Assert
            expect(result.range).toMatchObject({ days: 7 });
            expect(result.metrics).toEqual({});
        });
    });

    describe('what follows the range and what does not', () => {
        it('leaves inquiries, unanswered and favorites identical to the default (AC-10)', async () => {
            // Arrange
            addListing(world, { vertical: VerticalEnum.ACCOMMODATION });
            unanswered(world, { ownerId: OWNER_ID, count: 3 });
            world.advancedStats.add(OWNER_ID);

            // Act
            const base = await summary();
            const short = await summary({ days: 15 });

            // Assert
            const fixed = (metrics: unknown) => {
                const { inquiries, unansweredInquiries, favorites } = metrics as VerticalMetrics;
                return { inquiries, unansweredInquiries, favorites };
            };
            expect(fixed(short.metrics.accommodation)).toEqual(fixed(base.metrics.accommodation));
            expect(fixed(short.metrics.accommodation)).toMatchObject({
                unansweredInquiries: 3,
                favorites: 7
            });
        });

        it('keeps the omission note of a vertical without basic stats, with the range at the root (AC-11)', async () => {
            // Arrange
            addListing(world, { vertical: VerticalEnum.ACCOMMODATION });
            world.noBasicStats.set(OWNER_ID, new Set([VerticalEnum.ACCOMMODATION]));

            // Act
            const result = await summary({ preset: 'previous_month' });

            // Assert
            expect(result.metrics.accommodation).toMatchObject({ omitted: 'NO_STATS_ENTITLEMENT' });
            expect(result.range.label).toBe('previous_month');
            expect(entityViewService.getStatsForOwnListingsInRange).not.toHaveBeenCalled();
        });

        it('reads the same views for days: 7 as for period: 7d (same calendar days)', async () => {
            // Arrange
            addListing(world, { vertical: VerticalEnum.ACCOMMODATION });

            // Act
            const byDays = await summary({ days: 7 });
            const byPeriod = await summary({ period: '7d' });

            // Assert
            expect(byDays.range).toMatchObject({
                from: byPeriod.range.from,
                to: byPeriod.range.to
            });
            expect((byDays.metrics.accommodation as { views: number }).views).toBe(
                (byPeriod.metrics.accommodation as { views: number }).views
            );
        });
    });

    describe('cost', () => {
        it('makes the same number of reads for a 90-day range as for 7 days (AC-C32)', async () => {
            // Arrange
            addListing(world, { vertical: VerticalEnum.ACCOMMODATION });
            addListing(world, { vertical: VerticalEnum.VENUE });
            vi.restoreAllMocks();
            resetMocks();
            world = emptyWorld();
            addListing(world, { vertical: VerticalEnum.ACCOMMODATION });
            addListing(world, { vertical: VerticalEnum.VENUE });
            let spies = arrangeWorld(world);
            await summary({ days: 7 });
            const short = totalCalls(spies);
            vi.restoreAllMocks();
            resetMocks();
            spies = arrangeWorld(world);

            // Act
            await summary({ days: 90 });

            // Assert
            expect(short).toBeGreaterThan(0);
            expect(totalCalls(spies)).toBe(short);
        });

        it('fits the response budget with the range block included (AC-13)', async () => {
            // Arrange
            for (let n = 0; n < 5; n += 1) {
                addListing(world, { vertical: VerticalEnum.ACCOMMODATION });
            }

            // Act
            const result = await summary({ preset: 'this_month' });

            // Assert
            expect(measureResultChars({ value: result })).toBeLessThanOrEqual(MCP_RESULT_MAX_CHARS);
        });
    });
});
