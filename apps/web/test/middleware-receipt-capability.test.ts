/**
 * @file middleware-receipt-capability.test.ts
 * @description HOS-2765: the emailed «Ver recibo» link through the REAL `onRequest`.
 * The token is the only credential: it is decided before the session and before any
 * account gate, a rejected token is a 404 whatever the session, and nothing redirects
 * with the token in it.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { parseSessionUserMock } = vi.hoisted(() => ({ parseSessionUserMock: vi.fn() }));

vi.mock('../src/lib/middleware-helpers', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/lib/middleware-helpers')>();
    return { ...actual, parseSessionUser: parseSessionUserMock };
});
vi.mock('@/lib/env', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/env')>()),
    getApiUrl: () => 'https://api.hospeda.test',
    getInternalApiUrl: () => undefined,
    getInternalRequestSecret: () => undefined
}));

import { resetReceiptCapabilityRateLimit } from '../src/lib/account/receipt-capability';
import { onRequest } from '../src/middleware';

const RECEIPT = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'A'.repeat(43);
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

function context({ pathname, ip }: { readonly pathname: string; readonly ip?: string }) {
    return {
        url: new URL(`https://hospeda.test${pathname}`),
        locals: {} as Record<string, unknown>,
        isPrerendered: false,
        request: {
            headers: new Headers({
                cookie: 'better-auth.session_token=fake',
                ...(ip ? { 'cf-connecting-ip': ip } : {})
            })
        },
        redirect: vi.fn(
            (url: string, status = 302) =>
                new Response(null, { status, headers: { location: url } })
        ),
        rewrite: vi.fn(),
        cookies: { get: vi.fn() }
    };
}

async function run(pathname: string, ip?: string) {
    const ctx = context({ pathname, ip });
    const next = vi.fn().mockResolvedValue(new Response('page'));
    const response = await onRequest(ctx as never, next);
    return { ctx, next, response };
}

const apiPdf = () =>
    new Response(new Uint8Array(PDF), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf', 'Content-Length': '5' }
    });
const apiStatus = (status: number) =>
    new Response(JSON.stringify({ success: false }), {
        status,
        headers: { 'Content-Type': 'application/json' }
    });

const linkPath = (token = TOKEN) => `/es/mi-cuenta/recibos/${RECEIPT}/?t=${token}`;

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
    parseSessionUserMock.mockReset();
    resetReceiptCapabilityRateLimit();
    fetchMock = vi.fn(async () => apiPdf());
    vi.stubGlobal('fetch', fetchMock);
});

describe('capability link, valid token', () => {
    it('answers a guest straight with the PDF: 200, bytes, headers, no redirect, no session', async () => {
        const { ctx, next, response } = await run(linkPath());

        expect(response.status).toBe(200);
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(PDF));
        expect(response.headers.get('Content-Type')).toBe('application/pdf');
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(response.headers.get('Set-Cookie')).toBeNull();
        expect(ctx.redirect).not.toHaveBeenCalled();
        expect(ctx.rewrite).not.toHaveBeenCalled();
        expect(next).not.toHaveBeenCalled();
        expect(parseSessionUserMock).not.toHaveBeenCalled();
        expect(ctx.locals.user).toBeNull();
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(
            `https://api.hospeda.test/api/v1/public/billing-subscription/receipts/${RECEIPT}/pdf`
        );
        expect((init.headers as Record<string, string>)['x-receipt-token']).toBe(TOKEN);
        expect((init.headers as Record<string, string>).cookie).toBeUndefined();
    });

    it('is not diverted by the password-change gate and never puts the token in a redirect', async () => {
        parseSessionUserMock.mockResolvedValue({ id: 'u1', mustChangePassword: true, roles: [] });
        const { ctx, response } = await run(linkPath());
        expect(response.status).toBe(200);
        expect(ctx.redirect).not.toHaveBeenCalled();
    });
});

describe('capability link, rejected', () => {
    it.each([
        ['an unknown, expired or altered token (API 404)', linkPath(), 404],
        ['an empty token', `/es/mi-cuenta/recibos/${RECEIPT}/?t=`, 404],
        ['a malformed token', `/es/mi-cuenta/recibos/${RECEIPT}/?t=short`, 404],
        ['a malformed receipt id', `/es/mi-cuenta/recibos/not-a-uuid/?t=${TOKEN}`, 404]
    ])('answers %s with a private 404, for a guest', async (_name, pathname, status) => {
        fetchMock.mockImplementation(async () => apiStatus(404));
        const { ctx, response } = await run(pathname);
        expect(response.status).toBe(status);
        expect(response.headers.get('Content-Type')).toContain('text/html');
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(ctx.redirect).not.toHaveBeenCalled();
    });

    it('does not let a signed-in owner open the receipt with an altered token', async () => {
        parseSessionUserMock.mockResolvedValue({
            id: 'owner',
            mustChangePassword: false,
            roles: []
        });
        fetchMock.mockImplementation(async () => apiStatus(404));
        const { response } = await run(linkPath());
        expect(response.status).toBe(404);
        // Only the public token route was asked: the session route is never tried.
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/v1/public/');
        expect(parseSessionUserMock).not.toHaveBeenCalled();
    });

    it('tells an API outage apart from a rejected link', async () => {
        fetchMock.mockImplementation(async () => apiStatus(503));
        const { response } = await run(linkPath());
        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    });

    it('applies one conservative shared limit when no trusted IP header arrives', async () => {
        for (let i = 0; i < 60; i += 1) {
            const { response } = await run(
                `/es/mi-cuenta/recibos/${crypto.randomUUID()}/?t=${TOKEN}`
            );
            expect(response.status).toBe(200);
        }
        const limited = await run(linkPath());
        expect(limited.response.status).toBe(429);
        expect(limited.response.headers.get('Cache-Control')).toBe('private, no-store');
    });

    it('limits one visitor IP, and leaves other IPs alone', async () => {
        for (let i = 0; i < 20; i += 1) await run(linkPath(), '203.0.113.7');
        const limited = await run(linkPath(), '203.0.113.7');
        const other = await run(linkPath(), '203.0.113.8');
        expect(limited.response.status).toBe(429);
        expect(other.response.status).toBe(200);
    });
});

describe('capability link spellings (never redirected, token never in Location)', () => {
    it.each([
        ['without the trailing slash', `/es/mi-cuenta/recibos/${RECEIPT}?t=${TOKEN}`],
        ['without a locale', `/mi-cuenta/recibos/${RECEIPT}/?t=${TOKEN}`],
        ['without a locale or slash', `/mi-cuenta/recibos/${RECEIPT}?t=${TOKEN}`]
    ])('opens the PDF %s, normalized internally', async (_name, pathname) => {
        const { ctx, response } = await run(pathname);
        expect(response.status).toBe(200);
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(response.headers.get('Location')).toBeNull();
        expect(ctx.redirect).not.toHaveBeenCalled();
    });

    it('answers an unsupported language with the private 404, no redirect, no API call', async () => {
        const { ctx, response } = await run(`/xx/mi-cuenta/recibos/${RECEIPT}/?t=${TOKEN}`);
        expect(response.status).toBe(404);
        expect(response.headers.get('Location')).toBeNull();
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(ctx.redirect).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
        ['a regional tag', `/en-US/mi-cuenta/recibos/${RECEIPT}?t=${TOKEN}`],
        ['a regional tag with a slash', `/es-AR/mi-cuenta/recibos/${RECEIPT}/?t=${TOKEN}`],
        ['an uppercase language', `/EN/mi-cuenta/recibos/${RECEIPT}?t=${TOKEN}`]
    ])('answers %s as an unsupported language: private 404, no Location, no referrer', async (_name, pathname) => {
        const { ctx, response } = await run(pathname);
        expect(response.status).toBe(404);
        expect(response.headers.get('Location')).toBeNull();
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(ctx.redirect).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('answers a genuinely percent-encoded id segment with the private 404, never a redirect', async () => {
        const { ctx, response } = await run(`/es/mi-cuenta/recibos/a%2Fb/?t=${TOKEN}`);
        expect(response.status).toBe(404);
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(ctx.redirect).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('what is NOT a capability request', () => {
    it.each([
        ['the receipts list', `/es/mi-cuenta/recibos/?t=${TOKEN}`],
        ['a neighbouring account page', `/es/mi-cuenta/suscripcion/?t=${TOKEN}`],
        ['an extra path segment', `/es/mi-cuenta/recibos/${RECEIPT}/extra/?t=${TOKEN}`],
        ['two segments after recibos', `/es/mi-cuenta/recibos/a/b/?t=${TOKEN}`]
    ])('keeps %s behind the sign-in redirect for a guest', async (_name, pathname) => {
        parseSessionUserMock.mockResolvedValue(null);
        const { ctx, response } = await run(pathname);
        expect(response.status).toBeGreaterThanOrEqual(300);
        expect(response.status).toBeLessThan(400);
        expect(ctx.redirect).toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('keeps the tokenless receipt link on the login flow, return address without a token', async () => {
        parseSessionUserMock.mockResolvedValue(null);
        const { ctx, response } = await run(`/es/mi-cuenta/recibos/${RECEIPT}/`);
        expect(ctx.redirect).toHaveBeenCalled();
        expect(response.headers.get('location')).toContain('/es/auth/signin/');
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
