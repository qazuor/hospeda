/**
 * @file sandbox-account.test.ts
 *
 * HOS-2184: the read of `users.is_sandbox_account`. It must answer the stored
 * flag, and it must never answer `false` without a row saying so: a missing
 * row or a database error throws (the reader) or becomes a 503 (the resolver
 * `buildActorForUser` uses), so an outage cannot make a sandbox account
 * writable.
 *
 * `test/setup.ts` replaces this module globally with "not a sandbox"; this
 * suite reads the real one with `vi.importActual`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { limitMock, getDbMock } = vi.hoisted(() => {
    const limit = vi.fn();
    const where = vi.fn().mockReturnValue({ limit });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    return { limitMock: limit, getDbMock: vi.fn().mockReturnValue({ select }) };
});

vi.mock('@repo/db', () => ({
    getDb: getDbMock,
    users: { id: 'users.id', isSandboxAccount: 'users.isSandboxAccount' },
    eq: (column: unknown, value: unknown) => ({ column, value })
}));
vi.mock('../../src/utils/logger');

type SandboxModule = typeof import('../../src/lib/sandbox-account');

const USER_ID = '43a7b0fb-bde8-4109-a553-1134f2f917fd';

let sandbox: SandboxModule;

beforeEach(async () => {
    vi.clearAllMocks();
    sandbox = await vi.importActual<SandboxModule>('../../src/lib/sandbox-account');
});

describe('readSandboxAccountFlag', () => {
    it('answers true for a row flagged as sandbox', async () => {
        // Arrange
        limitMock.mockResolvedValueOnce([{ isSandboxAccount: true }]);

        // Act
        const result = await sandbox.readSandboxAccountFlag({ userId: USER_ID });

        // Assert
        expect(result).toBe(true);
    });

    it('answers false for a regular row (positive control)', async () => {
        // Arrange
        limitMock.mockResolvedValueOnce([{ isSandboxAccount: false }]);

        // Act
        const result = await sandbox.readSandboxAccountFlag({ userId: USER_ID });

        // Assert
        expect(result).toBe(false);
    });

    it('throws when the row is missing instead of assuming false', async () => {
        // Arrange
        limitMock.mockResolvedValueOnce([]);

        // Act + Assert
        await expect(sandbox.readSandboxAccountFlag({ userId: USER_ID })).rejects.toThrow(
            /has no row/
        );
    });

    it('propagates a database error', async () => {
        // Arrange
        limitMock.mockRejectedValueOnce(new Error('connection reset'));

        // Act + Assert
        await expect(sandbox.readSandboxAccountFlag({ userId: USER_ID })).rejects.toThrow(
            'connection reset'
        );
    });
});

describe('resolveSandboxAccountFlag', () => {
    it('answers the stored flag', async () => {
        // Arrange
        limitMock.mockResolvedValueOnce([{ isSandboxAccount: true }]);

        // Act
        const result = await sandbox.resolveSandboxAccountFlag({ userId: USER_ID });

        // Assert
        expect(result).toBe(true);
    });

    it('turns an unreadable flag into a 503, never into false', async () => {
        // Arrange
        limitMock.mockRejectedValueOnce(new Error('connection reset'));

        // Act + Assert
        await expect(sandbox.resolveSandboxAccountFlag({ userId: USER_ID })).rejects.toMatchObject({
            status: 503
        });
    });
});

describe('isSandboxActor', () => {
    it('is true only for an explicit true', () => {
        // Act + Assert
        expect(sandbox.isSandboxActor({ actor: { isSandboxAccount: true } })).toBe(true);
        expect(sandbox.isSandboxActor({ actor: { isSandboxAccount: false } })).toBe(false);
        expect(sandbox.isSandboxActor({ actor: {} })).toBe(false);
        expect(sandbox.isSandboxActor({ actor: undefined })).toBe(false);
    });
});
