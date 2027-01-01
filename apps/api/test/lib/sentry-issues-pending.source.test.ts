import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { PendingWorkService } from '@repo/service-core';
import { expect, it, vi } from 'vitest';
import { readCachedSentryIssues } from '../../src/lib/sentry-issues-cache';
import { fetchOpenSentryIssues } from '../../src/lib/sentry-issues-client';
import { sentryIssuesPendingQueue } from '../../src/lib/sentry-issues-pending.source';
import { injectClock } from '../../src/utils/clock';

vi.mock('../../src/lib/sentry-issues-client', () => ({ fetchOpenSentryIssues: vi.fn() }));

it('shares the seven-day capped snapshot and isolates failures, including missing configuration', async () => {
    let now = Date.parse('2026-12-10T12:00:00Z');
    const clock = { now: () => new Date(now) };
    injectClock({ clock });
    const actor = {
        id: 'operator',
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.SYSTEM_MAINTENANCE_MODE]
    };
    const service = new PendingWorkService({
        providers: [
            {
                key: 'postModeration',
                requiredPermissions: [],
                read: async () => ({ count: 2, oldestAt: null })
            }
        ],
        extraProviders: [sentryIssuesPendingQueue],
        logger: { warn: vi.fn() }
    });
    const read = () => service.listForActor({ actor, now: clock.now() });
    const cutoff = now - 7 * 86_400_000;
    const issue = (id: number, time: number) => ({
        id: String(id),
        shortId: `ISSUE-${id}`,
        level: 'error',
        title: 'Failure',
        project: { slug: 'api' },
        count: 1,
        userCount: 1,
        firstSeen: new Date(time).toISOString(),
        lastSeen: new Date(time).toISOString(),
        permalink: `https://example.test/issues/${id}`
    });
    const fetch = vi.mocked(fetchOpenSentryIssues);
    fetch.mockResolvedValueOnce({
        state: 'ok',
        hasMore: false,
        issues: [
            issue(98, cutoff - 1),
            ...Array.from({ length: 51 }, (_, i) => issue(i, cutoff + i))
        ]
    });
    const [snapshot, pending] = await Promise.all([readCachedSentryIssues(clock), read()]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(snapshot.issues).toHaveLength(50);
    expect(snapshot.hasMore).toBe(true);
    expect(pending.queues[1]).toEqual({
        key: 'sentryIssues',
        status: 'ok',
        count: 50,
        oldestAt: new Date(cutoff + 1).toISOString()
    });
    now += 60_000;
    fetch.mockResolvedValueOnce({
        state: 'ok',
        hasMore: false,
        issues: [issue(98, cutoff - 1), issue(99, now - 7 * 86_400_000)]
    });
    expect((await read()).queues[1]).toMatchObject({ status: 'ok', count: 1 });
    for (const reason of ['error', 'not_configured'] as const) {
        now += 60_000;
        fetch.mockResolvedValueOnce({ state: 'unavailable', reason });
        expect((await read()).queues).toEqual([
            { key: 'postModeration', status: 'ok', count: 2, oldestAt: null },
            { key: 'sentryIssues', status: 'unavailable', count: null, oldestAt: null }
        ]);
    }
    expect(
        (await service.listForActor({ actor: { ...actor, permissions: [] } })).queues
    ).toHaveLength(1);
});
