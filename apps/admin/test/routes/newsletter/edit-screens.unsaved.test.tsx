/**
 * Leaving the edition of a scheduled send or a campaign with unsaved changes (HOS-4490,
 * AC-F1-7.5). Runs on the real route tree and the real navigation blocker; only the session
 * and the HTTP layer are doubles.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routeTree } from '@/routeTree.gen';

vi.unmock('@tanstack/react-router');
vi.mock('@/components/DevtoolsGate', () => ({ DevtoolsGate: () => null }));
vi.mock('@/components/tour/TourAutoTrigger', () => ({ TourAutoTrigger: () => null }));

const server = vi.hoisted(() => ({
    failWrites: false,
    writes: [] as string[],
    campaign: {} as Record<string, unknown>,
    detail: {} as {
        schedule: Record<string, unknown>;
        version: Record<string, unknown>;
        bodies: unknown;
    }
}));
/** One stable object: a new one per render would re-run the effects of the layout forever. */
const session = vi.hoisted(() => ({
    user: { id: 'operator', roles: ['ADMIN'], permissions: [] as string[] },
    isAuthenticated: true,
    isLoading: false
}));

vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => session }));
vi.mock('@/lib/auth-session', () => ({
    fetchAuthSession: async () => ({
        userId: 'operator',
        isAuthenticated: true,
        roles: [RoleEnum.ADMIN],
        permissions: session.user.permissions,
        passwordChangeRequired: false,
        displayName: null,
        email: null,
        avatar: null,
        emailVerified: true,
        languageWeb: null
    })
}));
vi.mock('@/lib/api/admin-fetch', () => ({
    adminFetch: async ({ url, init }: { url: string; init?: RequestInit }) => {
        const { pathname } = new URL(url, 'https://example.test');
        const ok = (data: unknown) => Response.json({ success: true, data });
        if (init?.method && init.method !== 'GET') {
            server.writes.push(`${init.method} ${pathname}`);
            if (server.failWrites) {
                return Response.json(
                    { success: false, error: { code: 'INTERNAL_ERROR', message: 'down' } },
                    { status: 500 }
                );
            }
            const body = JSON.parse(String(init.body)) as Record<string, unknown>;
            if (pathname.includes('/campaigns/')) {
                server.campaign = { ...server.campaign, ...body };
                return ok(server.campaign);
            }
            if (pathname.endsWith('/versions')) {
                const { bodies, ...version } = body;
                server.detail = {
                    ...server.detail,
                    version: { ...server.detail.version, ...version, id: SECOND_VERSION },
                    bodies
                };
                return ok(server.detail);
            }
            const { recurrence, ...rest } = body as { recurrence?: Record<string, unknown> };
            server.detail = {
                ...server.detail,
                schedule: { ...server.detail.schedule, ...rest, ...recurrence }
            };
            return ok(server.detail.schedule);
        }
        if (pathname.endsWith('/campaigns/example')) return ok(server.campaign);
        if (pathname.endsWith('/schedules/example')) return ok(server.detail);
        if (pathname.endsWith('/calendar')) return ok([]);
        return ok({ items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });
    }
}));

const FIRST_VERSION = '00000000-0000-4000-8000-000000000001';
const SECOND_VERSION = '00000000-0000-4000-8000-000000000002';
const scheduleKey = 'admin-pages.marketing.newsletter.schedules';
const doc = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]
};
const lists = {
    schedule: '/comunicacion/newsletter/recurrentes',
    campaign: '/comunicacion/newsletter/campanas'
} as const;

/** Any other screen; a static one, so that only the screen being left is under test. */
const elsewhere = '/auth/forbidden';

const dialog = () => screen.queryByRole('alertdialog');
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

/** Opens the edition of `kind` and returns how to try to leave it. */
async function open(kind: keyof typeof lists) {
    const list = lists[kind];
    const router = createRouter({
        routeTree,
        context: {},
        history: createMemoryHistory({ initialEntries: [`${list}/example`] })
    });
    // The root route renders <html>. Inside a <div>, React never finds the root of an event.
    render(<RouterProvider router={router} />, { container: document });
    const path = () => router.state.location.pathname;
    return {
        path,
        leave: () =>
            act(async () => {
                void router.navigate({ to: elsewhere });
            }),
        expectAsked: async () => {
            expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
            expect(path()).toBe(`${list}/example`);
        },
        expectLeft: async () => {
            await waitFor(() => expect(path()).toBe(elsewhere));
            expect(dialog()).not.toBeInTheDocument();
        }
    };
}

beforeEach(() => {
    session.user.permissions = Object.values(PermissionEnum);
    server.failWrites = false;
    server.writes.length = 0;
    server.campaign = {
        id: 'example',
        title: 'Mayo',
        subject: 'Novedades',
        localeFilter: 'all',
        contentType: null,
        status: 'draft',
        bodyJson: doc
    };
    server.detail = {
        schedule: {
            id: 'example',
            name: 'Digest',
            frequency: 'daily',
            state: 'active',
            timeOfDayMinutes: 540,
            nextSlotAt: '2026-01-01T12:00:00Z'
        },
        version: {
            id: FIRST_VERSION,
            versionNumber: 1,
            enabledLocales: ['es'],
            contentType: 'offers',
            softCapPolicy: 'respect'
        },
        bodies: [{ locale: 'es', subject: 'Published', publicName: 'Hospeda', bodyJson: doc }]
    };
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('matchMedia', () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
    }));
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('editing a scheduled send', () => {
    const forms = [
        {
            form: 'content',
            field: () => screen.findByRole('textbox', { name: `${scheduleKey}.subject` }),
            draft: 'Draft',
            save: `${scheduleKey}.saveVersion`,
            write: 'POST /api/v1/admin/newsletter/schedules/example/versions'
        },
        {
            form: 'name',
            field: () => screen.findByRole('textbox', { name: `${scheduleKey}.name` }),
            draft: 'Draft',
            save: `${scheduleKey}.rename`,
            write: 'PATCH /api/v1/admin/newsletter/schedules/example'
        },
        {
            form: 'recurrence',
            field: () => screen.findByRole('combobox', { name: `${scheduleKey}.frequencyLabel` }),
            draft: 'weekly',
            save: `${scheduleKey}.saveRecurrence`,
            write: 'PATCH /api/v1/admin/newsletter/schedules/example/recurrence'
        }
    ];

    it('leaves without asking when nothing was touched', async () => {
        const page = await open('schedule');
        await screen.findByRole('textbox', { name: `${scheduleKey}.subject` });

        await page.leave();

        await page.expectLeft();
    });

    it.each(forms)('asks about an unsaved $form, and staying keeps it', async ({
        field,
        draft
    }) => {
        const page = await open('schedule');
        const input = await field();
        const saved = (input as HTMLInputElement).value;
        type(input, draft);

        await page.leave();

        await page.expectAsked();
        fireEvent.click(screen.getByRole('button', { name: 'admin-common.unsavedChanges.stay' }));
        await waitFor(() => expect(dialog()).not.toBeInTheDocument());
        expect(input).toHaveValue(draft);

        type(input, saved);
        await page.leave();
        await page.expectLeft();
    });

    it.each(forms)('does not ask once the $form was saved', async ({
        field,
        draft,
        save,
        write
    }) => {
        const page = await open('schedule');
        type(await field(), draft);
        const form = screen.getByRole('button', { name: save }).closest('form');
        if (!form) throw new Error('Expected a form');
        fireEvent.submit(form);
        await waitFor(() => expect(server.writes).toEqual([write]));
        await waitFor(() => expect(screen.getByRole('button', { name: save })).toBeInTheDocument());

        await waitFor(async () => {
            await page.leave();
            expect(page.path()).toBe(elsewhere);
        });
        expect(dialog()).not.toBeInTheDocument();
    });

    it('asks once, not once per form, and leaves when told to', async () => {
        const page = await open('schedule');
        for (const { field, draft } of forms) type(await field(), draft);

        await page.leave();

        await page.expectAsked();
        fireEvent.click(screen.getByRole('button', { name: 'admin-common.unsavedChanges.leave' }));
        await page.expectLeft();
    });

    it.each(forms)('keeps asking about the $form when saving it failed', async ({
        field,
        draft,
        save,
        write
    }) => {
        server.failWrites = true;
        const page = await open('schedule');
        type(await field(), draft);
        const form = screen.getByRole('button', { name: save }).closest('form');
        if (!form) throw new Error('Expected a form');
        fireEvent.submit(form);
        await waitFor(() => expect(server.writes).toEqual([write]));

        await page.leave();

        await page.expectAsked();
    });
});

describe('editing a campaign', () => {
    const title = () => screen.findByTestId('campaign-title-input');
    const autosave = () =>
        act(async () => {
            await vi.advanceTimersByTimeAsync(3100);
        });

    it('leaves without asking when nothing was touched', async () => {
        const page = await open('campaign');
        await title();

        await page.leave();

        await page.expectLeft();
    });

    it('asks while the autosave is pending', async () => {
        const page = await open('campaign');
        const input = await title();
        type(input, 'Mayo editado');

        await page.leave();

        await page.expectAsked();
        expect(server.writes).toEqual([]);
        fireEvent.click(screen.getByRole('button', { name: 'admin-common.unsavedChanges.stay' }));
        expect(input).toHaveValue('Mayo editado');
    });

    it('does not ask once the autosave saved everything', async () => {
        const page = await open('campaign');
        const input = await title();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        type(input, 'Mayo editado');
        await autosave();
        await waitFor(() => expect(server.campaign.title).toBe('Mayo editado'));
        await waitFor(() => expect(screen.getByTestId('save-draft-btn')).toBeEnabled());

        await page.leave();

        await page.expectLeft();
    });

    it('asks when the autosave failed, and staying keeps the text', async () => {
        server.failWrites = true;
        const page = await open('campaign');
        const input = await title();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        type(input, 'Mayo editado');
        await autosave();
        expect(await screen.findByText('Error al guardar')).toBeInTheDocument();

        await page.leave();

        await page.expectAsked();
        fireEvent.click(screen.getByRole('button', { name: 'admin-common.unsavedChanges.stay' }));
        expect(input).toHaveValue('Mayo editado');
    });

    it('does not ask after a manual save', async () => {
        const page = await open('campaign');
        type(await title(), 'Mayo editado');
        fireEvent.click(screen.getByTestId('save-draft-btn'));
        await waitFor(() => expect(server.campaign.title).toBe('Mayo editado'));
        await waitFor(() => expect(screen.getByTestId('save-draft-btn')).toBeEnabled());

        await page.leave();

        await page.expectLeft();
    });

    it('never asks in a campaign that can no longer be edited', async () => {
        server.campaign = { ...server.campaign, status: 'sent' };
        const page = await open('campaign');
        await title();

        await page.leave();

        await page.expectLeft();
    });
});
