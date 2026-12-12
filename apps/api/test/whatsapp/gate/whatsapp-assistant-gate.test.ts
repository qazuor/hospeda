import { readFileSync } from 'node:fs';
import { TrialStatusEnum, UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    evaluateWhatsAppGate,
    type WhatsAppGateDeps
} from '../../../src/whatsapp/gate/whatsapp-assistant-gate';

const ENTITLEMENT = 'whatsapp_assistant_access';
const LIMIT = 'max_whatsapp_interactions_per_month';
const TRIAL_LIMIT = 'max_whatsapp_interactions_per_trial';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const PLANS_URL = 'https://hospeda.test/es/planes/anfitriones/';
const VENUE_PLANS_URL = 'https://hospeda.test/es/planes/comer-y-salir/';
const EXPERIENCE_PLANS_URL = 'https://hospeda.test/es/planes/experiencias/';
/** What the mock returns when no vertical is asked for (the real port defaults to accommodation). */
const NO_VERTICAL_PLANS_URL = 'https://hospeda.test/es/planes/sin-vertical/';
const PANEL_URL = 'https://hospeda.test/es/mi-cuenta/asistentes-ia/';
const DEC_5 = new Date('2026-12-05T15:00:00Z');

interface SentNotice {
    readonly userId: string;
    readonly kind: string;
    /** HOS-2783: the quota set the notice was sent for (`quota_key`). */
    readonly quotaKey?: string;
    readonly createdAt: Date;
}

/** Quota-set keys (HOS-2783): the Argentina month starts at 03:00Z. */
/** The fixed reply that follows a cut-off (HOS-2921). */
const LIMIT_REPLY = {
    decision: 'deny_limit_reply',
    notice: { kind: 'quota_limit_reply' }
} as const;

const PHONE = '+5493442111111';
const ADDONS_URL = 'https://hospeda.test/es/mi-cuenta/complementos/';

const DEC_KEY = 'monthly@2026-12-01T03:00:00.000Z';
const NOV_KEY = 'monthly@2026-11-01T03:00:00.000Z';
const TRIAL_KEY = 'trial:accommodation@2026-11-10T03:00:00.000Z';

/** Builds fake ports: one vertical (accommodation) with the given access and limit. */
function makeGate(args: {
    readonly access?: boolean;
    readonly limit?: number;
    readonly count?: number;
    readonly pilot?: readonly string[] | undefined;
    /** Verticals that grant the entitlement (default: accommodation only). */
    readonly verticals?: readonly VerticalEnum[];
    /** Per-vertical monthly limit, over `limit`. */
    readonly verticalLimits?: Partial<Record<VerticalEnum, number>>;
    readonly sent?: SentNotice[];
    /** HOS-2783: an accommodation trial with the trial key, and its used count. */
    readonly trial?: {
        readonly limit: number;
        readonly used: number;
        readonly startedAt: Date;
        readonly endsAt: Date;
    };
}) {
    const sent = args.sent ?? [];
    const claimed = new Set<string>();
    const effectiveSet = vi.fn(async ({ vertical }: { userId: string; vertical: VerticalEnum }) => {
        const has =
            (args.access ?? true) &&
            (args.verticals ?? [VerticalEnum.ACCOMMODATION]).includes(vertical);
        return {
            entitlements: {
                get: ({ key }: { key: string }) => (key === ENTITLEMENT && has ? 1 : undefined)
            },
            limits: {
                get: ({ key }: { key: string }) => {
                    if (!has) return undefined;
                    if (key === LIMIT) {
                        const own = args.verticalLimits?.[vertical];
                        if (own !== undefined) return own;
                        return args.trial ? args.limit : (args.limit ?? 100);
                    }
                    if (key === TRIAL_LIMIT) return args.trial?.limit;
                    return undefined;
                }
            }
        } as never;
    });
    const countByKindInRange = vi.fn(
        async (input: { userId: string; kind: string; from: Date; to: Date; quotaKey?: string }) =>
            sent.filter(
                (row) =>
                    row.userId === input.userId &&
                    row.kind === input.kind &&
                    (input.quotaKey === undefined || row.quotaKey === input.quotaKey) &&
                    row.createdAt >= input.from &&
                    row.createdAt < input.to
            ).length
    );
    const countMonthlyAttributed = vi.fn(async () => args.count ?? 0);
    const countTrialAttributed = vi.fn(async () => args.trial?.used ?? 0);
    const findTrial = vi.fn(async () =>
        args.trial
            ? ({
                  status: TrialStatusEnum.TRIAL_ACTIVE,
                  trialPlanId: 'plan-trial',
                  startedAt: args.trial.startedAt,
                  endsAt: args.trial.endsAt
              } as never)
            : null
    );
    const plansUrl = vi.fn((input?: { vertical?: string }) => {
        if (input?.vertical === 'venue') return VENUE_PLANS_URL;
        if (input?.vertical === 'experience') return EXPERIENCE_PLANS_URL;
        if (input?.vertical === 'accommodation') return PLANS_URL;
        return NO_VERTICAL_PLANS_URL;
    });
    const deps: WhatsAppGateDeps = {
        effectiveSet,
        trials: { findTrial },
        consumption: { countMonthlyAttributed, countTrialAttributed },
        outbound: { countByKindInRange } as never,
        fixedReplyBrake: {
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
        plansUrl,
        panelUrl: () => PANEL_URL,
        addonsUrl: () => ADDONS_URL
    };
    return {
        deps,
        claimed,
        sent,
        effectiveSet,
        countByKindInRange,
        countMonthlyAttributed,
        plansUrl
    };
}

const run = (gate: ReturnType<typeof makeGate>, now: Date = DEC_5, userId = USER, phone = PHONE) =>
    evaluateWhatsAppGate({ userId, phone, now, deps: gate.deps });

describe('evaluateWhatsAppGate: access (AC-14)', () => {
    it('allows a user with access under the limit, with no notice', async () => {
        const gate = makeGate({ limit: 300, count: 10 });

        const result = await run(gate);

        expect(result).toMatchObject({ decision: 'allow' });
    });

    it('answers not-in-plan once, with the plans link, when there is no access', async () => {
        const gate = makeGate({ access: false });

        const first = await run(gate);

        expect(first.decision).toBe('deny_not_in_plan');
        if (first.decision !== 'deny_not_in_plan') return;
        expect(first.notice.kind).toBe('not_in_plan');
        expect(first.notice.text).toContain(NO_VERTICAL_PLANS_URL);
    });

    it('stays silent on the next not-in-plan message of the same window', async () => {
        const gate = makeGate({ access: false });
        await run(gate);

        const second = await run(gate);

        expect(second).toEqual({ decision: 'silent', reason: 'rate_brake' });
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

        expect(await run(gate)).toMatchObject({ decision: 'allow' });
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

    it('HOS-2995: the monthly warning offers the add-ons, the plans and the panel', async () => {
        const gate = makeGate({ limit: 100, count: 79 });

        const result = await run(gate);

        expect(result.decision).toBe('allow_with_warning');
        if (result.decision !== 'allow_with_warning') return;
        expect(result.notice.text).toContain(ADDONS_URL);
        expect(result.notice.text).toContain(PLANS_URL);
        expect(result.notice.text).toContain(PANEL_URL);
        expect(result.notice.text).not.toContain('mes que viene');
    });

    it('sends one warning per month: allows plainly once it was sent', async () => {
        const gate = makeGate({ limit: 100, count: 85 });
        gate.sent.push({
            userId: USER,
            kind: 'quota_warning_80',
            quotaKey: DEC_KEY,
            createdAt: new Date('2026-12-02T12:00:00Z')
        });

        expect(await run(gate)).toMatchObject({ decision: 'allow' });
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
            quotaKey: DEC_KEY,
            createdAt: new Date('2026-12-02T12:00:00Z')
        });

        expect(await run(gate)).toMatchObject({ decision: 'allow' });
    });

    it('sends one cut-off at count = limit, suggesting the panel', async () => {
        const gate = makeGate({ limit: 100, count: 100 });

        const result = await run(gate);

        expect(result.decision).toBe('deny_limit');
        if (result.decision !== 'deny_limit') return;
        expect(result.notice.kind).toBe('quota_cut_off');
        expect(result.notice.text).toContain(PANEL_URL);
        expect(result.notice.text).toContain(ADDONS_URL);
        expect(result.notice.text).toContain(PLANS_URL);
    });

    it('sends a fixed reply after the cut-off was sent, however far over the limit', async () => {
        const gate = makeGate({ limit: 100, count: 140 });
        gate.sent.push({
            userId: USER,
            kind: 'quota_cut_off',
            quotaKey: DEC_KEY,
            createdAt: new Date('2026-12-04T12:00:00Z')
        });

        expect(await run(gate)).toMatchObject(LIMIT_REPLY);
    });

    it('denies a limit of 0 with access', async () => {
        const gate = makeGate({ limit: 0, count: 0 });

        expect((await run(gate)).decision).toBe('deny_limit');
    });

    it('resets on a new Argentina month: counter and notices (AC-15)', async () => {
        const gate = makeGate({ limit: 100, count: 0 });
        gate.sent.push(
            {
                userId: USER,
                kind: 'quota_cut_off',
                quotaKey: NOV_KEY,
                createdAt: new Date('2026-11-30T20:00:00Z')
            },
            {
                userId: USER,
                kind: 'quota_warning_80',
                quotaKey: NOV_KEY,
                createdAt: new Date('2026-11-20T20:00:00Z')
            }
        );
        // 2026-12-01T03:00Z is the first instant of December in Argentina.
        const december = new Date('2026-12-01T03:00:00Z');

        const fresh = await run(gate, december);
        const gateAtEighty = makeGate({ limit: 100, count: 79, sent: gate.sent });
        const warned = await run(gateAtEighty, december);
        const gateOver = makeGate({ limit: 100, count: 100, sent: gate.sent });
        const cutAgain = await run(gateOver, december);

        expect(fresh).toMatchObject({ decision: 'allow' });
        expect(warned.decision).toBe('allow_with_warning');
        expect(cutAgain.decision).toBe('deny_limit');
    });

    it('treats the last instant of November (Argentina) as still November', async () => {
        const gate = makeGate({ limit: 100, count: 100 });
        gate.sent.push({
            userId: USER,
            kind: 'quota_cut_off',
            quotaKey: NOV_KEY,
            createdAt: new Date('2026-11-15T12:00:00Z')
        });

        const result = await run(gate, new Date('2026-12-01T02:59:59Z'));

        expect(result).toMatchObject(LIMIT_REPLY);
    });
});

describe('evaluateWhatsAppGate: unlimited', () => {
    it('allows with no notice and never reads the notice history', async () => {
        const gate = makeGate({ limit: UNLIMITED_LIMIT_VALUE, count: 1_000_000 });

        const result = await run(gate);

        expect(result).toMatchObject({ decision: 'allow' });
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
        expect(gate.countMonthlyAttributed).not.toHaveBeenCalled();
    });

    it('never admits a listed user WITHOUT the entitlement (it only narrows)', async () => {
        const gate = makeGate({ access: false, pilot: [USER] });

        const result = await run(gate);

        expect(result.decision).toBe('deny_not_in_plan');
    });
});

const TRIAL_FROM = new Date('2026-11-10T03:00:00Z');
const TRIAL_TO = new Date('2026-12-10T03:00:00Z');

describe('evaluateWhatsAppGate: trial window (HOS-2783)', () => {
    it('AC-11: answers the 50th trial interaction on Dec 2 (Dec 1 resets nothing) and hands back the terms', async () => {
        const gate = makeGate({
            trial: { limit: 50, used: 49, startedAt: TRIAL_FROM, endsAt: TRIAL_TO }
        });
        gate.sent.push({
            userId: USER,
            kind: 'quota_warning_80',
            quotaKey: TRIAL_KEY,
            createdAt: new Date('2026-11-25T12:00:00Z')
        });

        const result = await run(gate, new Date('2026-12-02T12:00:00Z'));

        expect(result.decision).toBe('allow');
        if (result.decision !== 'allow') return;
        expect(result.terms.map((term) => term.id)).toEqual(['trial:accommodation', 'monthly']);
    });

    it('AC-11/AC-23: cuts off at 50 of 50 with the trial copy and the plans link of the trial vertical', async () => {
        const gate = makeGate({
            trial: { limit: 50, used: 50, startedAt: TRIAL_FROM, endsAt: TRIAL_TO }
        });

        const result = await run(gate, new Date('2026-12-02T12:00:00Z'));

        expect(result.decision).toBe('deny_limit');
        if (result.decision !== 'deny_limit') return;
        expect(result.notice.kind).toBe('quota_cut_off');
        expect(result.notice.text).toContain(PLANS_URL);
        expect(result.notice.text).toContain('prueba');
        expect(gate.plansUrl).toHaveBeenCalledWith({ vertical: VerticalEnum.ACCOMMODATION });
    });

    it('AC-23: the trial cut-off goes out once per trial window, across the month boundary', async () => {
        const gate = makeGate({
            trial: { limit: 50, used: 50, startedAt: TRIAL_FROM, endsAt: TRIAL_TO }
        });
        gate.sent.push({
            userId: USER,
            kind: 'quota_cut_off',
            quotaKey: TRIAL_KEY,
            createdAt: new Date('2026-11-28T12:00:00Z')
        });

        expect(await run(gate, new Date('2026-12-02T12:00:00Z'))).toMatchObject(LIMIT_REPLY);
    });

    it('AC-12: after an extension with 50 used, no answer and no second cut-off', async () => {
        const gate = makeGate({
            trial: {
                limit: 50,
                used: 50,
                startedAt: TRIAL_FROM,
                endsAt: new Date('2026-12-20T03:00:00Z')
            }
        });
        gate.sent.push({
            userId: USER,
            kind: 'quota_cut_off',
            quotaKey: TRIAL_KEY,
            createdAt: new Date('2026-12-03T12:00:00Z')
        });

        expect(await run(gate, new Date('2026-12-06T12:00:00Z'))).toMatchObject(LIMIT_REPLY);
    });

    it('AC-22: warns with the trial copy at interaction 40 of 50, and not again at 41', async () => {
        const at40 = makeGate({
            trial: { limit: 50, used: 39, startedAt: TRIAL_FROM, endsAt: TRIAL_TO }
        });

        const warned = await run(at40, new Date('2026-12-02T12:00:00Z'));

        expect(warned.decision).toBe('allow_with_warning');
        if (warned.decision !== 'allow_with_warning') return;
        expect(warned.notice.kind).toBe('quota_warning_80');
        expect(warned.notice.text).toContain('40 de las 50');
        expect(warned.notice.text).toContain('prueba');
        // HOS-2995: trial plans + panel, never the add-ons.
        expect(warned.notice.text).toContain(PLANS_URL);
        expect(warned.notice.text).toContain(PANEL_URL);
        expect(warned.notice.text).not.toContain(ADDONS_URL);

        const at41 = makeGate({
            trial: { limit: 50, used: 40, startedAt: TRIAL_FROM, endsAt: TRIAL_TO },
            sent: [
                {
                    userId: USER,
                    kind: 'quota_warning_80',
                    quotaKey: TRIAL_KEY,
                    createdAt: new Date('2026-11-20T12:00:00Z')
                }
            ]
        });
        expect((await run(at41, new Date('2026-12-02T12:00:00Z'))).decision).toBe('allow');
    });

    it('warns again when a new term moves period.from (a month-only warning before the trial began)', async () => {
        // Paid monthly 100 + trial from Dec 10: the period starts at Dec 10, so a
        // warning sent on Dec 5 belongs to another period.
        const gate = makeGate({
            limit: 100,
            count: 79,
            trial: {
                limit: 50,
                used: 41,
                startedAt: new Date('2026-12-10T03:00:00Z'),
                endsAt: new Date('2027-01-09T03:00:00Z')
            },
            sent: [
                {
                    userId: USER,
                    kind: 'quota_warning_80',
                    quotaKey: DEC_KEY,
                    createdAt: new Date('2026-12-05T12:00:00Z')
                }
            ]
        });

        const result = await run(gate, new Date('2026-12-12T12:00:00Z'));

        // limit 150, remaining 9 + 21 = 30 → used 121 of 150 ≥ 80%
        expect(result.decision).toBe('allow_with_warning');
        if (result.decision !== 'allow_with_warning') return;
        expect(result.notice.text).toContain('Te quedan 29');
        // HOS-2995: the monthly term still has quota, so add-ons + plans + panel.
        expect(result.notice.text).toContain(ADDONS_URL);
        expect(result.notice.text).toContain(PLANS_URL);
        expect(result.notice.text).toContain(PANEL_URL);
    });
});

describe('evaluateWhatsAppGate: notices deduplicated per quota set (HOS-2783 spec 6.7)', () => {
    it('trial then paid month: the trial notices never silence the monthly warning and cut-off', async () => {
        // Arrange: trial notices on Dec 2 and Dec 4 lie inside the December range.
        const sent: SentNotice[] = [
            {
                userId: USER,
                kind: 'quota_warning_80',
                quotaKey: TRIAL_KEY,
                createdAt: new Date('2026-12-02T12:00:00Z')
            },
            {
                userId: USER,
                kind: 'quota_cut_off',
                quotaKey: TRIAL_KEY,
                createdAt: new Date('2026-12-04T12:00:00Z')
            }
        ];
        const at80 = makeGate({ limit: 300, count: 239, sent });
        const atLimit = makeGate({ limit: 300, count: 300, sent });
        const now = new Date('2026-12-20T12:00:00Z');

        // Act
        const warned = await run(at80, now);
        const cut = await run(atLimit, now);

        // Assert
        expect(warned).toMatchObject({
            decision: 'allow_with_warning',
            notice: { kind: 'quota_warning_80', quotaKey: DEC_KEY }
        });
        expect(cut).toEqual({
            decision: 'deny_limit',
            notice: {
                kind: 'quota_cut_off',
                text: expect.stringContaining(ADDONS_URL),
                quotaKey: DEC_KEY
            }
        });
    });

    it('trial then paid month: silent once the monthly cut-off of that month was sent', async () => {
        const gate = makeGate({
            limit: 300,
            count: 300,
            sent: [
                {
                    userId: USER,
                    kind: 'quota_cut_off',
                    quotaKey: DEC_KEY,
                    createdAt: new Date('2026-12-18T12:00:00Z')
                }
            ]
        });

        expect(await run(gate, new Date('2026-12-20T12:00:00Z'))).toMatchObject(LIMIT_REPLY);
    });

    it('month then trial: a month-only warning inside the new range does not silence the mixed warning', async () => {
        // Arrange: the trial starts on Dec 1 04:00, so the Dec 2 warning is inside the mixed range.
        const trialFrom = new Date('2026-12-01T04:00:00Z');
        const gate = makeGate({
            limit: 100,
            count: 85,
            trial: {
                limit: 50,
                used: 40,
                startedAt: trialFrom,
                endsAt: new Date('2026-12-31T04:00:00Z')
            },
            sent: [
                {
                    userId: USER,
                    kind: 'quota_warning_80',
                    quotaKey: DEC_KEY,
                    createdAt: new Date('2026-12-02T12:00:00Z')
                }
            ]
        });

        // Act
        const result = await run(gate, new Date('2026-12-05T12:00:00Z'));

        // Assert: limit 150, remaining 15 + 10 = 25, used 126 of 150.
        expect(result).toMatchObject({
            decision: 'allow_with_warning',
            notice: {
                kind: 'quota_warning_80',
                quotaKey: `trial:accommodation@${trialFrom.toISOString()}|${DEC_KEY}`
            }
        });
    });

    it('mixed after trial: trial-alone notices never silence the notices of trial plus month', async () => {
        // Arrange: trial notices on Dec 1 and Dec 2 lie inside the mixed range (from Dec 1).
        const sent: SentNotice[] = [
            {
                userId: USER,
                kind: 'quota_warning_80',
                quotaKey: TRIAL_KEY,
                createdAt: new Date('2026-12-01T12:00:00Z')
            },
            {
                userId: USER,
                kind: 'quota_cut_off',
                quotaKey: TRIAL_KEY,
                createdAt: new Date('2026-12-02T12:00:00Z')
            }
        ];
        const trial = { limit: 50, used: 50, startedAt: TRIAL_FROM, endsAt: TRIAL_TO };
        const mixedKey = `${TRIAL_KEY}|${DEC_KEY}`;
        const now = new Date('2026-12-08T12:00:00Z');

        // Act
        const warned = await run(makeGate({ limit: 100, count: 75, trial, sent }), now);
        const cut = await run(makeGate({ limit: 100, count: 100, trial, sent }), now);

        // Assert
        expect(warned).toMatchObject({
            decision: 'allow_with_warning',
            notice: { kind: 'quota_warning_80', quotaKey: mixedKey }
        });
        expect(cut).toMatchObject({
            decision: 'deny_limit',
            notice: { kind: 'quota_cut_off', quotaKey: mixedKey }
        });
    });
});

describe('evaluateWhatsAppGate: trial past endsAt before the expiry cron (AC-13)', () => {
    const expiredTrial = {
        limit: 50,
        used: 12,
        startedAt: TRIAL_FROM,
        endsAt: new Date('2026-12-01T03:00:00Z')
    };
    const expiredKey = `expired:trial:accommodation@${TRIAL_FROM.toISOString()}`;

    it('cuts off with the trial copy and the plans link, never "until next month"', async () => {
        const gate = makeGate({ trial: expiredTrial });

        const result = await run(gate, DEC_5);

        expect(result).toEqual({
            decision: 'deny_limit',
            notice: {
                kind: 'quota_cut_off',
                text: expect.stringContaining(PLANS_URL),
                quotaKey: expiredKey
            }
        });
        if (result.decision !== 'deny_limit') return;
        expect(result.notice.text).toContain('prueba');
        expect(result.notice.text).not.toContain('mes que viene');
        expect(gate.plansUrl).toHaveBeenCalledWith({ vertical: VerticalEnum.ACCOMMODATION });
    });

    it('sends that cut-off once per trial window, then stays silent', async () => {
        const gate = makeGate({
            trial: expiredTrial,
            sent: [
                {
                    userId: USER,
                    kind: 'quota_cut_off',
                    quotaKey: expiredKey,
                    createdAt: new Date('2026-12-02T12:00:00Z')
                }
            ]
        });

        expect(await run(gate, DEC_5)).toMatchObject(LIMIT_REPLY);
    });

    it('a monthly cut-off already sent does not silence the expired-trial cut-off', async () => {
        const gate = makeGate({
            trial: expiredTrial,
            sent: [
                {
                    userId: USER,
                    kind: 'quota_cut_off',
                    quotaKey: DEC_KEY,
                    createdAt: new Date('2026-12-02T12:00:00Z')
                }
            ]
        });

        expect((await run(gate, DEC_5)).decision).toBe('deny_limit');
    });
});

describe('whatsapp-assistant-gate source', () => {
    it('never writes an ai_usage row: notices are not interactions', () => {
        const source = readFileSync(
            new URL('../../../src/whatsapp/gate/whatsapp-assistant-gate.ts', import.meta.url),
            'utf8'
        );

        expect(source).not.toMatch(/recordAiUsage|enforceAiQuota|insertAttribution/);
    });
});

describe('evaluateWhatsAppGate: fixed replies and rate brake (HOS-2921)', () => {
    const CUT_OFF_SENT: SentNotice = {
        userId: USER,
        kind: 'quota_cut_off',
        quotaKey: DEC_KEY,
        createdAt: new Date('2026-12-04T12:00:00Z')
    };

    it('AC-1: the first cut-off does not claim the brake', async () => {
        const gate = makeGate({ limit: 100, count: 100 });

        const result = await run(gate);

        expect(result).toMatchObject({ decision: 'deny_limit' });
        expect(gate.claimed.size).toBe(0);
    });

    it('AC-2: the message right after the cut-off gets the fixed reply with its links', async () => {
        const gate = makeGate({ limit: 100, count: 100, sent: [CUT_OFF_SENT] });

        const result = await run(gate);

        expect(result).toMatchObject({
            decision: 'deny_limit_reply',
            notice: { kind: 'quota_limit_reply', quotaKey: DEC_KEY }
        });
        if (result.decision !== 'deny_limit_reply') return;
        expect(result.notice.text).toContain(ADDONS_URL);
        expect(result.notice.text).toContain(PLANS_URL);
        expect(result.notice.text).toContain(PANEL_URL);
        expect(result.notice.text).not.toContain('prueba');
    });

    it('AC-3: a second message inside the brake window is silent', async () => {
        const gate = makeGate({ limit: 100, count: 100, sent: [CUT_OFF_SENT] });
        await run(gate);

        expect(await run(gate)).toEqual({ decision: 'silent', reason: 'rate_brake' });
    });

    it('AC-5: releasing the slot after a failed send lets the next message through', async () => {
        const gate = makeGate({ limit: 100, count: 100, sent: [CUT_OFF_SENT] });
        const first = await run(gate);
        if (first.decision !== 'deny_limit_reply') throw new Error('expected a fixed reply');
        await first.release();

        expect((await run(gate)).decision).toBe('deny_limit_reply');
    });

    it('keys the brake by phone number, not by user', async () => {
        const gate = makeGate({ limit: 100, count: 100, sent: [CUT_OFF_SENT] });
        await run(gate);

        const otherPhone = await run(gate, DEC_5, USER, '+5493442222222');

        expect(otherPhone.decision).toBe('deny_limit_reply');
        expect([...gate.claimed]).toEqual([PHONE, '+5493442222222']);
    });

    it('AC-13: the brake is shared between the not-in-plan notice and the limit reply', async () => {
        const noPlan = makeGate({ access: false });
        await run(noPlan);

        const limited = makeGate({ limit: 100, count: 100, sent: [CUT_OFF_SENT] });
        for (const subject of noPlan.claimed) limited.claimed.add(subject);

        expect(await run(limited)).toEqual({ decision: 'silent', reason: 'rate_brake' });
    });

    it('AC-10: an expired trial answers after its cut-off with the trial plans link', async () => {
        const gate = makeGate({
            trial: {
                limit: 50,
                used: 50,
                startedAt: new Date('2026-11-10T03:00:00Z'),
                endsAt: new Date('2026-12-01T03:00:00Z')
            },
            sent: [
                {
                    userId: USER,
                    kind: 'quota_cut_off',
                    quotaKey: 'expired:trial:accommodation@2026-11-10T03:00:00.000Z',
                    createdAt: new Date('2026-12-02T12:00:00Z')
                }
            ]
        });

        const result = await run(gate, DEC_5);

        expect(result).toMatchObject(LIMIT_REPLY);
        if (result.decision !== 'deny_limit_reply') return;
        expect(result.notice.text).toContain(PLANS_URL);
        expect(result.notice.text).toContain('prueba');
    });

    it('AC-9: monthly plans link follows the vertical that adds to the monthly term (venue only)', async () => {
        const gate = makeGate({
            verticals: [VerticalEnum.VENUE],
            limit: 100,
            count: 100,
            sent: [CUT_OFF_SENT]
        });

        const result = await run(gate);

        expect(result.decision).toBe('deny_limit_reply');
        if (result.decision !== 'deny_limit_reply') return;
        expect(result.notice.text).toContain(VENUE_PLANS_URL);
        expect(result.notice.text).not.toContain(PLANS_URL);
    });

    it('does not pick a vertical with access but 0 monthly contribution (a courtesy)', async () => {
        const gate = makeGate({
            verticals: [VerticalEnum.ACCOMMODATION, VerticalEnum.EXPERIENCE],
            verticalLimits: { [VerticalEnum.ACCOMMODATION]: 0, [VerticalEnum.EXPERIENCE]: 100 },
            limit: 0,
            count: 100,
            sent: [CUT_OFF_SENT]
        });

        const result = await run(gate);

        expect(result.decision).toBe('deny_limit_reply');
        if (result.decision !== 'deny_limit_reply') return;
        expect(result.notice.text).toContain(EXPERIENCE_PLANS_URL);
        expect(result.notice.text).not.toContain(PLANS_URL);
    });

    it('AC-2: a live trial cut-off links the trial vertical plans and the panel', async () => {
        const gate = makeGate({
            verticals: [VerticalEnum.VENUE],
            trial: {
                limit: 50,
                used: 50,
                startedAt: new Date('2026-11-10T03:00:00Z'),
                endsAt: new Date('2027-01-10T03:00:00Z')
            },
            sent: [
                {
                    userId: USER,
                    kind: 'quota_cut_off',
                    quotaKey: 'trial:venue@2026-11-10T03:00:00.000Z',
                    createdAt: new Date('2026-12-04T12:00:00Z')
                }
            ]
        });

        const result = await run(gate);

        expect(result.decision).toBe('deny_limit_reply');
        if (result.decision !== 'deny_limit_reply') return;
        expect(result.notice.text).toContain(VENUE_PLANS_URL);
        expect(result.notice.text).toContain(PANEL_URL);
        expect(result.notice.text).toContain('prueba');
    });
});
