/**
 * HOS-3217 F2 (T-14): personal access links. Token generation, hash at rest,
 * uniform refusal, revocation and the opening counter hand-off.
 */
import { createHash } from 'node:crypto';
import type { PublicStatsAccessLinkModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ACCESS_LINK_NOT_FOUND_MESSAGE,
    deriveAccessLinkStatus,
    PublicStatsAccessLinkService
} from '../../../src/services/publicStats/access-link.service.js';
import {
    generatePublicStatsAccessToken,
    hashPublicStatsAccessToken
} from '../../../src/services/publicStats/access-link-token.js';
import { setLogger } from '../../../src/utils/logging.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';

const NOW = new Date('2026-12-24T12:00:00.000Z');
const ADMIN = {
    id: '11111111-1111-4111-8111-111111111111',
    role: RoleEnum.ADMIN,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE]
};
const RECORDER_ONLY = {
    ...ADMIN,
    permissions: [PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE]
};

type Row = {
    id: string;
    tokenHash: string;
    tokenHint: string;
    label: string;
    createdBy: string;
    createdAt: Date;
    expiresAt: Date;
    revokedAt: Date | null;
    revokedBy: string | null;
    firstOpenedAt: Date | null;
    lastOpenedAt: Date | null;
    openCount: number;
};

function makeService() {
    const rows = new Map<string, Row>();
    const links = {
        insertLink: vi.fn(async ({ values }: { values: Partial<Row> }) => {
            const row = {
                id: crypto.randomUUID(),
                revokedAt: null,
                revokedBy: null,
                firstOpenedAt: null,
                lastOpenedAt: null,
                openCount: 0,
                ...values
            } as Row;
            rows.set(row.id, row);
            return row;
        }),
        findByTokenHash: vi.fn(async ({ tokenHash }: { tokenHash: string }) =>
            [...rows.values()].find((r) => r.tokenHash === tokenHash)
        ),
        listWithCreator: vi.fn(async () =>
            [...rows.values()].map((r) => ({ ...r, createdByName: 'Ana' }))
        ),
        findByIdWithCreator: vi.fn(async ({ id }: { id: string }) => {
            const r = rows.get(id);
            return r ? { ...r, createdByName: 'Ana' } : undefined;
        }),
        revoke: vi.fn(
            async ({ id, revokedBy, now }: { id: string; revokedBy: string; now: Date }) => {
                const r = rows.get(id);
                if (r && r.revokedAt === null) {
                    r.revokedAt = now;
                    r.revokedBy = revokedBy;
                }
                return r;
            }
        ),
        recordOpen: vi.fn(async () => true)
    };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const service = new PublicStatsAccessLinkService(
        { logger: logger as never },
        { links: links as unknown as PublicStatsAccessLinkModel, clock: () => NOW }
    );
    return { service, links, rows, logger };
}

describe('access token', () => {
    it('is hst_ plus 43 base64url characters, unique, with a hint of its last 4', () => {
        const a = generatePublicStatsAccessToken();
        const b = generatePublicStatsAccessToken();
        expect(a.token).toMatch(/^hst_[A-Za-z0-9_-]{43}$/);
        expect(a.token).not.toBe(b.token);
        expect(a.hint).toBe(a.token.slice(-4));
        expect(a.hash).toBe(createHash('sha256').update(a.token).digest('hex'));
        expect(hashPublicStatsAccessToken({ token: a.token }).hash).toBe(a.hash);
    });
});

describe('create / list / revoke', () => {
    let ctx: ReturnType<typeof makeService>;
    beforeEach(() => {
        ctx = makeService();
    });

    it('stores only the hash and the hint, and returns the token once', async () => {
        const result = await ctx.service.create({ actor: ADMIN, label: 'Hotel Sol' });
        const created = result.data;
        expect(created?.token).toMatch(/^hst_/);
        const stored = ctx.links.insertLink.mock.calls[0]?.[0].values;
        expect(JSON.stringify(stored)).not.toContain(created?.token);
        expect(stored?.tokenHash).toBe(
            hashPublicStatsAccessToken({ token: created?.token ?? '' }).hash
        );
        expect(stored?.tokenHint).toBe(created?.token.slice(-4));
        // Default expiry: 30 days.
        expect(stored?.expiresAt?.toISOString()).toBe('2027-01-23T12:00:00.000Z');
        // The listing never carries the token.
        const listed = await ctx.service.list({ actor: ADMIN });
        expect(JSON.stringify(listed.data)).not.toContain(created?.token);
        expect(listed.data?.items[0]).toMatchObject({ label: 'Hotel Sol', status: 'active' });
    });

    it('never hands the raw token to any logger, including the one the wrapper logs through', async () => {
        const wrapperLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        setLogger(wrapperLogger as never);
        try {
            const { data } = await ctx.service.create({ actor: ADMIN, label: 'Hotel Sol' });
            expect(data?.token).toMatch(/^hst_/);
            const calls = (l: typeof wrapperLogger) => [
                ...l.info.mock.calls,
                ...l.warn.mock.calls,
                ...l.error.mock.calls,
                ...l.debug.mock.calls
            ];
            // The wrapper really logged (otherwise this test proves nothing).
            expect(calls(wrapperLogger).length).toBeGreaterThan(0);
            const everything = JSON.stringify([...calls(wrapperLogger), ...calls(ctx.logger)]);
            expect(everything).not.toContain(data?.token);
            expect(everything).not.toContain(data?.token.slice(4));
        } finally {
            setLogger(serviceLogger);
        }
    });

    it('honours the chosen expiry and refuses an unsupported one', async () => {
        const ok = await ctx.service.create({ actor: ADMIN, label: 'X', expiresInDays: 7 });
        expect(ok.data?.expiresAt).toBe('2026-12-31T12:00:00.000Z');
        const bad = await ctx.service.create({ actor: ADMIN, label: 'X', expiresInDays: 10 });
        expect(bad.error?.code).toBe('VALIDATION_ERROR');
    });

    it('needs ANALYTICS_TRACKING_MODE_MANAGE; the recorder permission is not enough', async () => {
        expect((await ctx.service.create({ actor: RECORDER_ONLY, label: 'X' })).error?.code).toBe(
            'FORBIDDEN'
        );
        expect((await ctx.service.list({ actor: RECORDER_ONLY })).error?.code).toBe('FORBIDDEN');
        expect(
            (await ctx.service.revoke({ actor: RECORDER_ONLY, id: crypto.randomUUID() })).error
                ?.code
        ).toBe('FORBIDDEN');
        expect(ctx.links.insertLink).not.toHaveBeenCalled();
    });

    it('revokes (state revoked), is idempotent, and answers NOT_FOUND for an unknown id', async () => {
        const { data } = await ctx.service.create({ actor: ADMIN, label: 'X' });
        const first = await ctx.service.revoke({ actor: ADMIN, id: data?.id ?? '' });
        expect(first.data?.status).toBe('revoked');
        const second = await ctx.service.revoke({ actor: ADMIN, id: data?.id ?? '' });
        expect(second.data?.status).toBe('revoked');
        const missing = await ctx.service.revoke({ actor: ADMIN, id: crypto.randomUUID() });
        expect(missing.error?.code).toBe('NOT_FOUND');
    });
});

describe('authorize / openSession', () => {
    let ctx: ReturnType<typeof makeService>;
    beforeEach(() => {
        ctx = makeService();
    });

    async function issue(over: Partial<Row> = {}) {
        const { data } = await ctx.service.create({ actor: ADMIN, label: 'Hotel Sol' });
        const row = ctx.rows.get(data?.id ?? '') as Row;
        Object.assign(row, over);
        return { token: data?.token ?? '', row };
    }

    it('opens a live token and counts the opening with the 10 minute window', async () => {
        const { token, row } = await issue();
        const session = await ctx.service.openSession({ token });
        expect(session).toEqual({ label: 'Hotel Sol', expiresAt: row.expiresAt });
        expect(ctx.links.recordOpen).toHaveBeenCalledWith({
            id: row.id,
            now: NOW,
            debounceMinutes: 10
        });
    });

    it('answers the identical NOT_FOUND for unknown, expired and revoked tokens', async () => {
        const live = await issue();
        const expired = await issue({ expiresAt: new Date(NOW.getTime() - 1) });
        const revoked = await issue({ revokedAt: NOW });
        const unknown = `hst_`;

        const errors = [] as unknown[];
        for (const token of [unknown, expired.token, revoked.token]) {
            ctx.links.findByTokenHash.mockClear();
            ctx.links.recordOpen.mockClear();
            const failure = await ctx.service.authorize({ token }).catch((e: unknown) => e);
            errors.push(failure);
            // One read each, never a write.
            expect(ctx.links.findByTokenHash).toHaveBeenCalledTimes(1);
            expect(ctx.links.recordOpen).not.toHaveBeenCalled();
        }
        for (const e of errors) {
            expect(e).toMatchObject({ code: 'NOT_FOUND', message: ACCESS_LINK_NOT_FOUND_MESSAGE });
        }
        expect(await ctx.service.authorize({ token: live.token })).toMatchObject({
            label: 'Hotel Sol'
        });
    });

    it('logs the reason but never the token', async () => {
        const revoked = await issue({ revokedAt: NOW });
        await ctx.service.authorize({ token: revoked.token }).catch(() => undefined);
        await ctx.service.authorize({ token: 'hst_unknownunknownunknown' }).catch(() => undefined);
        const logged = JSON.stringify([
            ...ctx.logger.info.mock.calls,
            ...ctx.logger.warn.mock.calls,
            ...ctx.logger.error.mock.calls,
            ...ctx.logger.debug.mock.calls
        ]);
        expect(logged).toContain('revoked');
        expect(logged).not.toContain(revoked.token);
        expect(logged).not.toContain('hst_unknownunknownunknown');
    });

    it('does not count an opening for a refused token', async () => {
        const expired = await issue({ expiresAt: new Date(NOW.getTime() - 1000) });
        await expect(ctx.service.openSession({ token: expired.token })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        expect(ctx.links.recordOpen).not.toHaveBeenCalled();
    });
});

describe('deriveAccessLinkStatus', () => {
    const future = new Date(NOW.getTime() + 1000);
    const past = new Date(NOW.getTime() - 1000);
    it('is revoked over expired over active, with expiry exactly at the instant', () => {
        expect(
            deriveAccessLinkStatus({ link: { revokedAt: null, expiresAt: future }, now: NOW })
        ).toBe('active');
        expect(
            deriveAccessLinkStatus({ link: { revokedAt: null, expiresAt: NOW }, now: NOW })
        ).toBe('expired');
        expect(
            deriveAccessLinkStatus({ link: { revokedAt: NOW, expiresAt: past }, now: NOW })
        ).toBe('revoked');
    });
});
