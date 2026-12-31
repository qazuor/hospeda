import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AuthState } from '@/lib/auth-session';
import { readPanelSession } from '@/lib/session-read-gate';

const { fetchAuthSession } = vi.hoisted(() => ({ fetchAuthSession: vi.fn() }));
vi.mock('@/lib/auth-session', () => ({ fetchAuthSession }));

beforeEach(() => {
    vi.stubGlobal('window', { localStorage: { getItem: () => null } });
});
afterEach(() => vi.unstubAllGlobals());

it('shares the navigation guard session read across a preload and two navigations', async () => {
    const session = {
        userId: 'operator',
        isAuthenticated: true,
        permissions: ['ACCESS_PANEL_ADMIN']
    } satisfies Partial<AuthState>;
    fetchAuthSession.mockResolvedValue(session);
    const signal = new AbortController().signal;

    await expect(
        readPanelSession({ pathname: '/pendientes', preload: true, signal })
    ).resolves.toBe(session);
    await expect(
        readPanelSession({ pathname: '/clientes/usuarios', preload: false, signal })
    ).resolves.toBe(session);
    await expect(readPanelSession({ pathname: '/cuenta', preload: false, signal })).resolves.toBe(
        session
    );

    expect(fetchAuthSession).toHaveBeenCalledTimes(1);
});
