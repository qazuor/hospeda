/**
 * `/auth/me` — the account flags that ride on the session (H-158).
 *
 * WHY THIS ENDPOINT CARRIES `ownsHostTradeListing` AT ALL. An approved
 * provider is an ordinary account: no role change, no `HOST_TRADE_*`
 * permission (HOS-278 AC-7). So nothing in `actor.roles` or
 * `actor.permissions` can tell the web whether to show the provider entry in
 * the account sidebar, and the layout that renders that sidebar wraps 123
 * pages. Asking a second endpoint from there put a blocking round-trip on
 * every one of them; this payload is already fetched once per protected
 * request, so the answer rides along for free.
 *
 * The tests below pin the two halves that matter: the flag reflects reality,
 * and a guest never pays for it.
 */

import { AuthMeResponseSchema } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';

const { mockGetOwn, mockOwnsActivePartner, mockFindUser } = vi.hoisted(() => ({
    mockGetOwn: vi.fn(),
    mockOwnsActivePartner: vi.fn(),
    mockFindUser: vi.fn()
}));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    UserModel: class {
        findById = mockFindUser;
    }
}));

// PARTIAL mocks, via `importOriginal`. Replacing either barrel wholesale takes
// the suite down at load time — `@repo/db` alone is imported by half the
// middleware graph — and swapping out `@repo/service-core` entirely would also
// swap `ServiceError`, breaking every `instanceof` check downstream.
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    HostTradeService: class {
        getOwn = mockGetOwn;
    },
    PartnerService: class {
        ownsActivePartner = mockOwnsActivePartner;
    }
}));

import { handleAuthMe } from '../../../src/routes/auth/me';

/** A `Context` carrying only what the handler reads. */
function ctxWith(actor: Record<string, unknown>) {
    return { get: (key: string) => (key === 'actor' ? actor : undefined) } as never;
}

const AUTHENTICATED = {
    id: '11111111-1111-4111-8111-111111111111',
    permissions: [] as string[],
    roles: ['USER']
};

/** The guest shape `createGuestActor()` produces — `isGuestActor` keys off the id. */
const GUEST = { id: 'guest', permissions: [] as string[], roles: ['GUEST'] };

describe('GET /auth/me — ownsHostTradeListing (H-158)', () => {
    it('reports true when the account owns a listing', async () => {
        mockGetOwn.mockResolvedValue({ data: { trade: { id: 'ht-1' } } });

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.ownsHostTradeListing).toBe(true);
    });

    it('reports false when the account owns none', async () => {
        mockGetOwn.mockResolvedValue({ data: { trade: null } });

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.ownsHostTradeListing).toBe(false);
    });

    it('does NOT look up a listing for a guest', async () => {
        // The cost guarantee. `/auth/me` is `skipAuth`, so it answers 200 with
        // a guest actor for every anonymous visitor — a lookup here would be
        // paid on anonymous traffic, which is the bulk of it.
        mockGetOwn.mockReset();

        const result = await handleAuthMe(ctxWith(GUEST));

        expect(mockGetOwn).not.toHaveBeenCalled();
        expect(result.ownsHostTradeListing).toBe(false);
    });

    it('degrades to false, and still answers, when the lookup fails', async () => {
        // A missing nav entry is recoverable on the next render. A 500 from
        // `/auth/me` is not: the web middleware treats a failed session parse
        // as anonymous, so it would sign the user out of every account page.
        mockGetOwn.mockRejectedValue(new Error('db down'));

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.ownsHostTradeListing).toBe(false);
        expect(result.isAuthenticated).toBe(true);
    });
});

describe('GET /auth/me — ownsPartner (HOS-2551)', () => {
    it('reports true when the account owns a live partner', async () => {
        mockGetOwn.mockResolvedValue({ data: { trade: null } });
        mockOwnsActivePartner.mockResolvedValue({ data: { owns: true } });

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.ownsPartner).toBe(true);
    });

    it('reports false when the account owns none', async () => {
        mockOwnsActivePartner.mockResolvedValue({ data: { owns: false } });

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.ownsPartner).toBe(false);
    });

    it('reports false when the partner probe throws (non-blocking)', async () => {
        mockOwnsActivePartner.mockRejectedValue(new Error('db down'));

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.ownsPartner).toBe(false);
        expect(result.isAuthenticated).toBe(true);
    });

    it('does NOT probe for a guest', async () => {
        mockOwnsActivePartner.mockReset();

        const result = await handleAuthMe(ctxWith(GUEST));

        expect(mockOwnsActivePartner).not.toHaveBeenCalled();
        expect(result.ownsPartner).toBe(false);
    });

    it('degrades to false, and still answers, when the probe fails', async () => {
        mockGetOwn.mockResolvedValue({ data: { trade: null } });
        mockOwnsActivePartner.mockRejectedValue(new Error('db down'));

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.ownsPartner).toBe(false);
        expect(result.isAuthenticated).toBe(true);
    });
});

describe('GET /auth/me — languageWeb (HOS-3226)', () => {
    it('returns the language saved on the stored row', async () => {
        mockFindUser.mockResolvedValue({ settings: { languageWeb: 'pt' } });

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.languageWeb).toBe('pt');
    });

    it.each([
        ['no language key', { settings: { newsletter: true } }],
        ['no settings', { settings: null }],
        ['no row', null],
        ['an unsupported value', { settings: { languageWeb: 'fr' } }],
        ['a non-string value', { settings: { languageWeb: 3 } }]
    ])('returns null with %s, never a default', async (_label, row) => {
        mockFindUser.mockResolvedValue(row);

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.languageWeb).toBeNull();
    });

    it('returns null, and still answers, when the row read fails', async () => {
        mockFindUser.mockRejectedValue(new Error('db down'));

        const result = await handleAuthMe(ctxWith(AUTHENTICATED));

        expect(result.languageWeb).toBeNull();
        expect(result.isAuthenticated).toBe(true);
    });

    it('returns the new value on the next call after a change (AC-11)', async () => {
        // The stale copy a cookie-cached session would still carry is on the
        // context: the handler must ignore it and read the row.
        const staleContext = {
            get: (key: string) =>
                key === 'actor' ? AUTHENTICATED : { settings: { languageWeb: 'es' } }
        } as never;
        mockFindUser.mockResolvedValueOnce({ settings: { languageWeb: 'es' } });
        mockFindUser.mockResolvedValueOnce({ settings: { languageWeb: 'en' } });

        const before = await handleAuthMe(staleContext);
        const after = await handleAuthMe(staleContext);

        expect(before.languageWeb).toBe('es');
        expect(after.languageWeb).toBe('en');
    });

    it('travels next to the stay of an operator, both of the same account (HOS-354)', async () => {
        const expiresAt = '2026-12-24T12:00:00.000Z';
        mockFindUser.mockResolvedValue({ settings: { languageWeb: 'pt' } });
        const context = {
            get: (key: string) =>
                ({
                    actor: { ...AUTHENTICATED, name: 'Ana', email: 'a@test.com' },
                    actAs: { expiresAt }
                })[key]
        } as never;

        const result = await handleAuthMe(context);

        expect(result).toMatchObject({
            languageWeb: 'pt',
            actingAs: { name: 'Ana', email: 'a@test.com', expiresAt },
            canReturnToOwnAccount: false
        });
    });

    it('does not read any row for a guest', async () => {
        mockFindUser.mockReset();

        const result = await handleAuthMe(ctxWith(GUEST));

        expect(mockFindUser).not.toHaveBeenCalled();
        expect(result.languageWeb).toBeNull();
    });

    it('is declared on the response schema, so it is not stripped', () => {
        const parsed = AuthMeResponseSchema.shape.languageWeb.safeParse('en');

        expect(parsed).toEqual({ success: true, data: 'en' });
    });
});
