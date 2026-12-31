/**
 * Evaluation of feature flags (HOS-3686): one set of rules for every consumer,
 * the registry default, and what is answered while the database is down.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    clearFeatureFlagCache,
    FeatureFlagService
} from '../../../src/services/feature-flags/feature-flags.service';
import type { Actor } from '../../../src/types';

/** `beforeCommit` runs after the change, with its transaction still open. */
const transaction = vi.hoisted(() => ({
    beforeCommit: undefined as undefined | (() => Promise<void>)
}));

vi.mock('../../../src/utils/transaction', () => ({
    withServiceTransaction: async (fn: (ctx: object) => Promise<unknown>) => {
        const result = await fn({ hookState: {} });
        await transaction.beforeCommit?.();
        return result;
    }
}));

const USER_ID = '00000000-0000-4000-8000-000000000999';
const OTHER_USER_ID = '00000000-0000-4000-8000-000000000998';
const FLAG_ID = '00000000-0000-4000-8000-000000000001';
/** Declared in the registry: on by default, `global`. */
const GLOBAL_KEY = 'feedback-widget';
/** The other declared one, off by default: it is in every answer of `evaluateAll`. */
const DECLARED_OFF = { 'accommodation-families': false };

const actor: Actor = {
    id: '00000000-0000-4000-8000-000000000100',
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: [PermissionEnum.FEATURE_FLAG_MANAGE]
};

const row = (overrides: Record<string, unknown> = {}) => ({
    id: FLAG_ID,
    key: 'dark-launch',
    description: 'A flag',
    enabled: false,
    isActive: true,
    forceOnUserIds: [] as string[],
    forceOffUserIds: [] as string[],
    enabledForRoles: [] as string[],
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    createdById: null,
    updatedById: null,
    ...overrides
});

const model = {
    findAllForEvaluation: vi.fn(),
    findById: vi.fn(),
    toggleActive: vi.fn(),
    softDelete: vi.fn(),
    createAuditLog: vi.fn()
};
const service = new FeatureFlagService(model as never);
const dbDown = () => model.findAllForEvaluation.mockRejectedValue(new Error('connection refused'));

beforeEach(() => {
    vi.resetAllMocks();
    transaction.beforeCommit = undefined;
    clearFeatureFlagCache();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('evaluateFlag() rules', () => {
    it.each([
        ['on for everybody', { enabled: true }, {}, true],
        ['active but not enabled', { enabled: false }, {}, false],
        ['forced on for the user', { forceOnUserIds: [USER_ID] }, { userId: USER_ID }, true],
        [
            'forced on for somebody else',
            { forceOnUserIds: [OTHER_USER_ID] },
            { userId: USER_ID },
            false
        ],
        [
            'forced off for the user, although enabled',
            { enabled: true, forceOffUserIds: [USER_ID] },
            { userId: USER_ID },
            false
        ],
        [
            'forced on and off at once: on wins',
            { forceOnUserIds: [USER_ID], forceOffUserIds: [USER_ID] },
            { userId: USER_ID },
            true
        ],
        [
            'forced off wins over the role',
            { forceOffUserIds: [USER_ID], enabledForRoles: [RoleEnum.HOST] },
            { userId: USER_ID, roles: [RoleEnum.HOST] },
            false
        ],
        [
            'on for any of the held roles',
            { enabledForRoles: [RoleEnum.EDITOR] },
            { roles: [RoleEnum.HOST, RoleEnum.EDITOR] },
            true
        ],
        [
            'on for a role the user does not hold',
            { enabledForRoles: [RoleEnum.EDITOR] },
            { roles: [RoleEnum.HOST] },
            false
        ],
        [
            'cut: every reason to be on loses',
            {
                isActive: false,
                enabled: true,
                forceOnUserIds: [USER_ID],
                enabledForRoles: [RoleEnum.HOST]
            },
            { userId: USER_ID, roles: [RoleEnum.HOST] },
            false
        ]
    ])('%s', async (_label, overrides, context, expected) => {
        model.findAllForEvaluation.mockResolvedValue([row(overrides)]);

        expect(await service.evaluateFlag('dark-launch', context)).toBe(expected);
    });

    it.each([
        ['forced on while off', { enabled: false, forceOnUserIds: [USER_ID] }, false],
        ['forced off while on', { enabled: true, forceOffUserIds: [USER_ID] }, true],
        ['on for the role while off', { enabled: false, enabledForRoles: [RoleEnum.HOST] }, false]
    ])('a global flag ignores the exceptions: %s', async (_label, overrides, expected) => {
        model.findAllForEvaluation.mockResolvedValue([row({ key: GLOBAL_KEY, ...overrides })]);
        const context = { userId: USER_ID, roles: [RoleEnum.HOST] };

        expect(await service.evaluateFlag(GLOBAL_KEY, context)).toBe(expected);
        expect((await service.evaluateAll({ context }))[GLOBAL_KEY]).toBe(expected);
    });
});

describe('without a row', () => {
    beforeEach(() => {
        model.findAllForEvaluation.mockResolvedValue([]);
    });

    it('a registered flag takes the default of the registry', async () => {
        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(true);
    });

    it.each(['unknown-flag', 'constructor'])('the unregistered key %s is off', async (key) => {
        expect(await service.evaluateFlag(key)).toBe(false);
    });
});

describe('evaluateAll()', () => {
    it('gives the user the flags forced for them, and the others as false (AC-F3-6.2)', async () => {
        model.findAllForEvaluation.mockResolvedValue([
            row({ key: 'mine', forceOnUserIds: [USER_ID] }),
            row({ key: 'by-role', enabledForRoles: [RoleEnum.HOST] }),
            row({ key: 'off' }),
            row({ key: 'cut', enabled: true, isActive: false })
        ]);

        expect(
            await service.evaluateAll({ context: { userId: USER_ID, roles: [RoleEnum.HOST] } })
        ).toEqual({
            ...DECLARED_OFF,
            [GLOBAL_KEY]: true,
            mine: true,
            'by-role': true,
            off: false,
            cut: false
        });
        expect(await service.evaluateAll({ context: { userId: OTHER_USER_ID } })).toEqual({
            ...DECLARED_OFF,
            [GLOBAL_KEY]: true,
            mine: false,
            'by-role': false,
            off: false,
            cut: false
        });
    });

    it('the row of a registered flag wins over its default', async () => {
        model.findAllForEvaluation.mockResolvedValue([
            row({ key: GLOBAL_KEY, enabled: true, isActive: false })
        ]);

        expect(await service.evaluateAll({ context: {} })).toEqual({
            ...DECLARED_OFF,
            [GLOBAL_KEY]: false
        });
    });
});

describe('cache', () => {
    it('reads once per minute, for both evaluations', async () => {
        vi.useFakeTimers();
        model.findAllForEvaluation.mockResolvedValue([row({ enabled: true })]);

        await service.evaluateFlag('dark-launch');
        await service.evaluateAll({ context: {} });
        expect(model.findAllForEvaluation).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(60_001);
        await service.evaluateFlag('dark-launch');
        expect(model.findAllForEvaluation).toHaveBeenCalledTimes(2);
    });

    it('a write is visible on the next evaluation', async () => {
        const live = row({ enabled: true });
        const cut = { ...live, isActive: false };
        model.findAllForEvaluation.mockResolvedValueOnce([live]).mockResolvedValue([cut]);
        model.findById.mockResolvedValue(live);
        model.toggleActive.mockResolvedValue(cut);
        expect(await service.evaluateFlag('dark-launch')).toBe(true);

        await service.toggleFlag(actor, FLAG_ID, false);

        expect(await service.evaluateFlag('dark-launch')).toBe(false);
    });
});

describe('two API instances (AC-F3-6.8)', () => {
    /** Loads the service again: each process keeps its own cache. */
    const newInstance = async () => {
        vi.resetModules();
        const module = await import('../../../src/services/feature-flags/feature-flags.service');
        return new module.FeatureFlagService(model as never);
    };

    it('the one that did not take the change learns it when its minute is over', async () => {
        const live = row({ key: GLOBAL_KEY, enabled: true });
        const cut = { ...live, isActive: false };
        const first = await newInstance();
        const second = await newInstance();
        vi.useFakeTimers();
        model.findById.mockResolvedValue(live);
        model.toggleActive.mockResolvedValue(cut);
        model.findAllForEvaluation.mockResolvedValue([live]);
        expect(await first.evaluateFlag(GLOBAL_KEY)).toBe(true);
        expect(await second.evaluateFlag(GLOBAL_KEY)).toBe(true);

        await first.toggleFlag(actor, FLAG_ID, false);
        model.findAllForEvaluation.mockResolvedValue([cut]);

        expect(await first.evaluateFlag(GLOBAL_KEY)).toBe(false);
        vi.advanceTimersByTime(59_000);
        expect(await second.evaluateFlag(GLOBAL_KEY)).toBe(true);
        vi.advanceTimersByTime(1_001);
        expect(await second.evaluateFlag(GLOBAL_KEY)).toBe(false);
        // Loads the service graph twice from scratch, which alone passed 5 s on a busy CI runner.
    }, 30_000);
});

describe('while the database is down (AC-F3-6.3)', () => {
    it('without a known value, answers the registry default and does not throw', async () => {
        dbDown();

        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(true);
        expect(await service.evaluateFlag('dark-launch')).toBe(false);
        expect(await service.evaluateAll({ context: {} })).toEqual({
            ...DECLARED_OFF,
            [GLOBAL_KEY]: true
        });
    });

    it('does not cache that default: the next read decides', async () => {
        model.findAllForEvaluation
            .mockRejectedValueOnce(new Error('connection refused'))
            .mockResolvedValue([row({ key: GLOBAL_KEY, isActive: false })]);

        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(true);
        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(false);
    });

    it('a cut flag stays cut long after its value expired', async () => {
        vi.useFakeTimers();
        model.findAllForEvaluation.mockResolvedValue([
            row({ key: GLOBAL_KEY, enabled: true, isActive: false })
        ]);
        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(false);
        dbDown();
        vi.advanceTimersByTime(24 * 60 * 60_000);

        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(false);
        expect(await service.evaluateAll({ context: {} })).toEqual({
            ...DECLARED_OFF,
            [GLOBAL_KEY]: false
        });
    });

    it('a flag cut right before the outage stays cut', async () => {
        const live = row({ key: GLOBAL_KEY, enabled: true });
        model.findAllForEvaluation.mockResolvedValue([live]);
        model.findById.mockResolvedValue(live);
        model.toggleActive.mockResolvedValue({ ...live, isActive: false });
        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(true);

        await service.toggleFlag(actor, FLAG_ID, false);
        dbDown();

        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(false);
    });

    it('a delete whose outcome is unknown does not bring a cut flag back', async () => {
        const cut = row({ key: GLOBAL_KEY, enabled: true, isActive: false });
        model.findAllForEvaluation.mockResolvedValue([cut]);
        model.findById.mockResolvedValue(cut);
        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(false);
        model.softDelete.mockRejectedValue(new Error('connection lost'));
        dbDown();

        await expect(service.deleteFlag(actor, FLAG_ID)).rejects.toThrow('connection lost');

        expect(await service.evaluateFlag(GLOBAL_KEY)).toBe(false);
    });
});

describe('the cache and the commit of a change (AC-F3-6.4)', () => {
    const live = row({ enabled: true });
    const cut = { ...live, isActive: false };

    beforeEach(() => {
        model.findById.mockResolvedValue(live);
        model.toggleActive.mockResolvedValue(cut);
    });

    it('drops what was read before the commit, not before it', async () => {
        model.findAllForEvaluation.mockResolvedValue([live]);
        // Until the commit every other reader still sees the old row, and caches it.
        transaction.beforeCommit = async () => {
            expect(await service.evaluateFlag(live.key)).toBe(true);
            model.findAllForEvaluation.mockResolvedValue([cut]);
        };

        await service.toggleFlag(actor, FLAG_ID, false);

        expect(await service.evaluateFlag(live.key)).toBe(false);
    });

    it('keeps answering the old value when the change was rolled back', async () => {
        model.createAuditLog.mockRejectedValue(new Error('audit failed'));
        model.findAllForEvaluation.mockResolvedValueOnce([live]);
        expect(await service.evaluateFlag(live.key)).toBe(true);

        await expect(service.toggleFlag(actor, FLAG_ID, false)).rejects.toThrow('audit failed');
        dbDown();

        expect(await service.evaluateFlag(live.key)).toBe(true);
    });
});
