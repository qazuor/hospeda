/**
 * @file confirmation-token-store.revoke.test.ts
 * @description `revokesEarlier` of the confirmation store (HOS-2926): a new
 * preview revokes every earlier token of the same user, client, tool and
 * subject, so an old confirmation cannot commit text A after text B was asked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));
vi.mock('../../../src/utils/redis', () => ({ getRedisClient: vi.fn() }));

import {
    type ConfirmationRedis,
    consumeConfirmationToken,
    issueConfirmationToken
} from '../../../src/mcp/tools/confirmation-token-store';

function makeFakeRedis() {
    const data = new Map<string, string>();
    const redis = {
        set: vi.fn(async (key: string, value: string) => {
            data.set(key, value);
            return 'OK';
        }),
        getdel: vi.fn(async (key: string) => {
            const value = data.get(key) ?? null;
            data.delete(key);
            return value;
        }),
        get: vi.fn(async (key: string) => data.get(key) ?? null)
    };
    return { redis: redis as unknown as ConfirmationRedis, spies: redis, data };
}

const SCOPE = {
    userId: 'user-1',
    clientId: 'client-1',
    tool: 'reply_review',
    subjectId: 'review-1'
};

describe('confirmation-token-store revokesEarlier', () => {
    let fake: ReturnType<typeof makeFakeRedis>;
    let deps: { getRedis: () => Promise<ConfirmationRedis | undefined> };

    beforeEach(() => {
        fake = makeFakeRedis();
        deps = { getRedis: async () => fake.redis };
    });

    async function issue(text: string, revokesEarlier = true): Promise<string> {
        const issued = await issueConfirmationToken({
            ...SCOPE,
            payload: { text },
            revokesEarlier,
            ...deps
        });
        if (!issued.ok) throw new Error('expected a token');
        return issued.token;
    }

    const consume = (token: string, text: string, revokesEarlier = true) =>
        consumeConfirmationToken({ ...SCOPE, payload: { text }, token, revokesEarlier, ...deps });

    it('refuses the token of an earlier preview once a newer one exists', async () => {
        // Arrange
        const tokenA = await issue('A');
        await issue('B');

        // Act
        const result = await consume(tokenA, 'A');

        // Assert
        expect(result).toEqual({ ok: false, reason: 'INVALID' });
    });

    it('accepts the latest token after an earlier one was refused', async () => {
        // Arrange
        const tokenA = await issue('A');
        const tokenB = await issue('B');
        await consume(tokenA, 'A');

        // Act
        const result = await consume(tokenB, 'B');

        // Assert
        expect(result).toEqual({ ok: true });
    });

    it('stores only the sha256 of the latest token, with the token TTL', async () => {
        // Act
        const token = await issue('A');

        // Assert
        const latestCall = fake.spies.set.mock.calls.find(([key]) =>
            String(key).startsWith('mcp:confirm-latest:reply_review:')
        );
        expect(latestCall).toBeDefined();
        expect(String(latestCall?.[1])).not.toContain(token);
        expect(latestCall?.slice(2)).toEqual(['EX', 600]);
        expect(String(latestCall?.[0])).not.toContain('client-1');
    });

    it('does not let a preview of another review revoke this one', async () => {
        // Arrange
        const tokenA = await issue('A');
        await issueConfirmationToken({
            ...SCOPE,
            subjectId: 'review-2',
            payload: { text: 'B' },
            revokesEarlier: true,
            ...deps
        });

        // Act
        const result = await consume(tokenA, 'A');

        // Assert
        expect(result).toEqual({ ok: true });
    });

    it('fails closed when the latest marker is missing', async () => {
        // Arrange
        const token = await issue('A');
        for (const key of fake.data.keys()) {
            if (key.startsWith('mcp:confirm-latest:')) fake.data.delete(key);
        }

        // Act
        const result = await consume(token, 'A');

        // Assert
        expect(result).toEqual({ ok: false, reason: 'INVALID' });
    });

    it('answers UNAVAILABLE when reading the marker fails', async () => {
        // Arrange
        const token = await issue('A');
        fake.spies.get.mockRejectedValueOnce(new Error('down'));

        // Act
        const result = await consume(token, 'A');

        // Assert
        expect(result).toEqual({ ok: false, reason: 'UNAVAILABLE' });
    });

    it('leaves tools that do not opt in untouched', async () => {
        // Arrange
        const tokenA = await issue('A', false);
        await issue('B', false);

        // Act
        const result = await consume(tokenA, 'A', false);

        // Assert
        expect(result).toEqual({ ok: true });
        expect(fake.spies.get).not.toHaveBeenCalled();
    });
});
