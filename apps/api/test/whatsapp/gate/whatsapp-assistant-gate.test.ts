import { readFileSync } from 'node:fs';
import { UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    evaluateWhatsAppGate,
    type WhatsAppGateDeps
} from '../../../src/whatsapp/gate/whatsapp-assistant-gate';

const ENTITLEMENT = 'whatsapp_assistant_access';
const LIMIT = 'max_whatsapp_interactions_per_month';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const PLANS_URL = 'https://hospeda.test/es/planes/anfitriones/';
const PANEL_URL = 'https://hospeda.test/es/mi-cuenta/asistentes-ia/';
const DEC_5 = new Date('2026-12-05T15:00:00Z');

interface SentNotice {
    readonly userId: string;
    readonly kind: string;
    readonly createdAt: Date;
}

/** Builds fake ports: one vertical (accommodation) with the given access and limit. */
function makeGate(args: {
    readonly access?: boolean;
    readonly limit?: number;
    readonly count?: number;
    readonly pilot?: readonly string[] | undefined;
    readonly sent?: SentNotice[];
}) {
    const sent = args.sent ?? [];
    const claimed = new Set<string>();
    const effectiveSet = vi.fn(async ({ vertical }: { userId: string; vertical: VerticalEnum }) => {
        const has = (args.access ?? true) && vertical === VerticalEnum.ACCOMMODATION;
        return {
            entitlements: {
                get: ({ key }: { key: string }) => (key === ENTITLEMENT && has ? 1 : undefined)
            },
            limits: {
                get: ({ key }: { key: string }) =>
                    key === LIMIT && has ? (args.limit ?? 100) : undefined
            }
        } as never;
    });
    const countByKindInRange = vi.fn(
        async (input: { userId: string; kind: string; from: Date; to: Date }) =>
            sent.filter(
                (row) =>
                    row.userId === input.userId &&
                    row.kind === input.kind &&
                    row.createdAt >= input.from &&
                    row.createdAt < input.to
            ).length
    );
    const getMonthlyCallCount = vi.fn(async () => args.count ?? 0);
    const deps: WhatsAppGateDeps = {
        effectiveSet,
        getMonthlyCallCount,
        outbound: { countByKindInRange } as never,
        notInPlanWindow: {
            claim: async ({ subject }) => {
                const first = !claimed.has(subject);
                claimed.add(subject);
                return { first };
            },
            release: async ({ subject }) => {
                claimed.delete(subject);
            }
        },
        pilotUserIds: () => args.pilot,
        plansUrl: () => PLANS_URL,
        panelUrl: () => PANEL_URL
    };
    return { deps, sent, effectiveSet, countByKindInRange, getMonthlyCallCount };
}

const run = (gate: ReturnType<typeof makeGate>, now: Date = DEC_5, userId = USER) =>
    evaluateWhatsAppGate({ userId, now, deps: gate.deps });

describe('evaluateWhatsAppGate: access (AC-14)', () => {
    it('allows a user with access under the limit, with no notice', async () => {
        const gate = makeGate({ limit: 300, count: 10 });

        const result = await run(gate);

        expect(result).toEqual({ decision: 'allow' });
    });

    it('answers not-in-plan once, with the plans link, when there is no access', async () => {
        const gate = makeGate({ access: false });

        const first = await run(gate);

        expect(first.decision).toBe('deny_not_in_plan');
        if (first.decision !== 'deny_not_in_plan') return;
        expect(first.notice.kind).toBe('not_in_plan');
        expect(first.notice.text).toContain(PLANS_URL);
    });

    it('stays silent on the next not-in-plan message of the same window', async () => {
        const gate = makeGate({ access: false });
        await run(gate);

        const second = await run(gate);

        expect(second).toEqual({ decision: 'silent', reason: 'not_in_plan_repeat' });
    });

    it('hands the not-in-plan slot back when the caller releases it after a failed send', async () => {
        const gate = makeGate({ access: false });
        const first = await run(gate);
        if (first.decision !== 'deny_not_in_plan') throw new Error('expected a deny');
        await first.release();

        const second = await run(gate);

        expect(second.decision).toBe('deny_not_in_plan');
    });

    it('keeps the slot claimed while the notice is in flight (concurrent messages stay silent)', async () => {
        const gate = makeGate({ access: false });
        const [first, concurrent] = await Promise.all([run(gate), run(gate)]);

        expect([first.decision, concurrent.decision].sort()).toEqual([
            'deny_not_in_plan',
            'silent'
        ]);
    });

    it('allows an add-on holder with a small limit', async () => {
        const gate = makeGate({ limit: 100, count: 0 });

        expect((await run(gate)).decision).toBe('allow');
    });
});

describe('evaluateWhatsAppGate: 80% warning', () => {
    it('does not warn on the interaction before 80%', async () => {
        const gate = makeGate({ limit: 100, count: 78 });

        expect(await run(gate)).toEqual({ decision: 'allow' });
    });

    it('warns exactly when the interaction reaches 80% (count + 1 = 80 of 100)', async () => {
        const gate = makeGate({ limit: 100, count: 79 });

        const result = await run(gate);

        expect(result.decision).toBe('allow_with_warning');
        if (result.decision !== 'allow_with_warning') return;
        expect(result.notice.kind).toBe('quota_warning_80');
        expect(result.notice.text).toContain('80');
        expect(result.notice.text).toContain('100');
    });

    it('sends one warning per month: allows plainly once it was sent', async () => {
        const gate = makeGate({ limit: 100, count: 85 });
        gate.sent.push({
            userId: USER,
            kind: 'quota_warning_80',
            createdAt: new Date('2026-12-02T12:00:00Z')
        });

        expect(await run(gate)).toEqual({ decision: 'allow' });
    });

    it('still warns when the last interaction is the one that crosses 80% (limit 5, 4th)', async () => {
        const gate = makeGate({ limit: 5, count: 3 });

        expect((await run(gate)).decision).toBe('allow_with_warning');
    });
});

describe('evaluateWhatsAppGate: cut-off (AC-15)', () => {
    it('allows the interaction that lands exactly on the limit', async () => {
        const gate = makeGate({ limit: 100, count: 99 });
        gate.sent.push({
            userId: USER,
            kind: 'quota_warning_80',
            createdAt: new Date('2026-12-02T12:00:00Z')
        });

        expect(await run(gate)).toEqual({ decision: 'allow' });
    });

    it('sends one cut-off at count = limit, suggesting the panel', async () => {
        const gate = makeGate({ limit: 100, count: 100 });

        const result = await run(gate);

        expect(result.decision).toBe('deny_limit');
        if (result.decision !== 'deny_limit') return;
        expect(result.notice.kind).toBe('quota_cut_off');
        expect(result.notice.text).toContain(PANEL_URL);
        expect(result.notice.text).toContain('MCP');
    });

    it('is silent after the cut-off was sent, however far over the limit', async () => {
        const gate = makeGate({ limit: 100, count: 140 });
        gate.sent.push({
            userId: USER,
            kind: 'quota_cut_off',
            createdAt: new Date('2026-12-04T12:00:00Z')
        });

        expect(await run(gate)).toEqual({ decision: 'silent', reason: 'limit_repeat' });
    });

    it('denies a limit of 0 with access', async () => {
        const gate = makeGate({ limit: 0, count: 0 });

        expect((await run(gate)).decision).toBe('deny_limit');
    });

    it('resets on a new Argentina month: counter and notices (AC-15)', async () => {
        const gate = makeGate({ limit: 100, count: 0 });
        gate.sent.push(
            { userId: USER, kind: 'quota_cut_off', createdAt: new Date('2026-11-30T20:00:00Z') },
            { userId: USER, kind: 'quota_warning_80', createdAt: new Date('2026-11-20T20:00:00Z') }
        );
        // 2026-12-01T03:00Z is the first instant of December in Argentina.
        const december = new Date('2026-12-01T03:00:00Z');

        const fresh = await run(gate, december);
        const gateAtEighty = makeGate({ limit: 100, count: 79, sent: gate.sent });
        const warned = await run(gateAtEighty, december);
        const gateOver = makeGate({ limit: 100, count: 100, sent: gate.sent });
        const cutAgain = await run(gateOver, december);

        expect(fresh).toEqual({ decision: 'allow' });
        expect(warned.decision).toBe('allow_with_warning');
        expect(cutAgain.decision).toBe('deny_limit');
    });

    it('treats the last instant of November (Argentina) as still November', async () => {
        const gate = makeGate({ limit: 100, count: 100 });
        gate.sent.push({
            userId: USER,
            kind: 'quota_cut_off',
            createdAt: new Date('2026-11-15T12:00:00Z')
        });

        const result = await run(gate, new Date('2026-12-01T02:59:59Z'));

        expect(result).toEqual({ decision: 'silent', reason: 'limit_repeat' });
    });
});

describe('evaluateWhatsAppGate: unlimited', () => {
    it('allows with no notice and never reads the notice history', async () => {
        const gate = makeGate({ limit: UNLIMITED_LIMIT_VALUE, count: 1_000_000 });

        const result = await run(gate);

        expect(result).toEqual({ decision: 'allow' });
        expect(gate.countByKindInRange).not.toHaveBeenCalled();
    });
});

describe('evaluateWhatsAppGate: pilot allowlist', () => {
    it.each([
        ['undefined', undefined],
        ['empty', [] as readonly string[]]
    ])('admits every user with access when the allowlist is %s', async (_label, pilot) => {
        const gate = makeGate({ pilot });

        expect((await run(gate)).decision).toBe('allow');
    });

    it('admits a listed user with access', async () => {
        const gate = makeGate({ pilot: [OTHER, USER] });

        expect((await run(gate)).decision).toBe('allow');
    });

    it('matches the listed id case-insensitively', async () => {
        const gate = makeGate({ pilot: [USER.toUpperCase()] });

        expect((await run(gate)).decision).toBe('allow');
    });

    it('is silent for a user with access who is not listed, and reads nothing', async () => {
        const gate = makeGate({ pilot: [OTHER] });

        const result = await run(gate);

        expect(result).toEqual({ decision: 'silent', reason: 'not_in_pilot' });
        expect(gate.effectiveSet).not.toHaveBeenCalled();
        expect(gate.getMonthlyCallCount).not.toHaveBeenCalled();
    });

    it('never admits a listed user WITHOUT the entitlement (it only narrows)', async () => {
        const gate = makeGate({ access: false, pilot: [USER] });

        const result = await run(gate);

        expect(result.decision).toBe('deny_not_in_plan');
    });
});

describe('whatsapp-assistant-gate source', () => {
    it('never writes an ai_usage row: notices are not interactions', () => {
        const source = readFileSync(
            new URL('../../../src/whatsapp/gate/whatsapp-assistant-gate.ts', import.meta.url),
            'utf8'
        );

        expect(source).not.toMatch(/recordAiUsage|enforceAiQuota/);
    });
});
