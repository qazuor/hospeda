import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { ScheduleHistory } from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/ScheduleHistory';
import { Route as ScheduleRoute } from '@/routes/_authed/comunicacion/newsletter/recurrentes/$scheduleId';
import { Route as RunRoute } from '@/routes/_authed/comunicacion/newsletter/recurrentes/$scheduleId_.runs.$runId';

const mocks = vi.hoisted(() => ({
    detail: vi.fn(),
    save: vi.fn(),
    simulate: vi.fn(),
    fetchVersion: vi.fn(),
    run: vi.fn(),
    runs: vi.fn()
}));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: { component: () => ReactNode }) => ({
        options,
        useParams: () => ({ scheduleId: 'schedule', runId: 'run' })
    }),
    Link: ({ children, params }: { children: ReactNode; params?: { campaignId?: string } }) => (
        <a
            href={
                params?.campaignId
                    ? `/comunicacion/newsletter/campanas/${params.campaignId}`
                    : '#target'
            }
        >
            {children}
        </a>
    ),
    useNavigate: () => vi.fn()
}));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/components/newsletter/RichTextEditor', () => ({ RichTextEditor: () => null }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useHasPermission: (permission: string) => permission === 'newsletter.schedule.write'
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'en',
        t: (key: string, params?: Record<string, unknown>) =>
            [key.split('.').at(-1), ...Object.values(params ?? {})].join(' ')
    })
}));
vi.mock('@/hooks/newsletter/use-newsletter-schedules', () => ({
    useNewsletterSchedule: mocks.detail,
    useCreateScheduleVersion: () => ({ mutateAsync: mocks.save }),
    useSimulateSchedule: () => ({ mutateAsync: mocks.simulate }),
    useScheduleSimulationTestSend: () => ({}),
    useScheduleCalendar: () => ({}),
    useScheduleConfig: () => ({}),
    useRenameSchedule: () => ({}),
    useChangeScheduleRecurrence: () => ({}),
    useScheduleVersion: mocks.fetchVersion,
    useScheduleVersions: () => ({}),
    useScheduleRuns: mocks.runs,
    useScheduleRun: mocks.run
}));
vi.mock('@/hooks/use-entity-refs', () => ({
    useEntityRefs: () => ({
        refFor: (ref: { type: string; id: string }) => ({
            ...ref,
            status: 'ok',
            name: 'Nota de reemplazo',
            context: []
        })
    })
}));

afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});

const Page = ScheduleRoute.options.component as () => ReactNode;
const RunPage = RunRoute.options.component as () => ReactNode;
const baseId = '00000000-0000-4000-8000-000000000001';
const slotAt = '2026-01-01T12:00:00Z';
const base = {
    schedule: {
        id: 'schedule',
        name: 'Digest',
        frequency: 'daily',
        state: 'active',
        timeOfDayMinutes: 540,
        nextSlotAt: slotAt
    },
    version: {
        id: baseId,
        versionNumber: 1,
        enabledLocales: ['es'],
        contentType: 'offers',
        softCapPolicy: 'respect'
    },
    bodies: [
        {
            locale: 'es',
            subject: 'Published',
            publicName: 'Hospeda',
            bodyJson: {
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]
            }
        }
    ]
};
const fresh = {
    ...base,
    version: { ...base.version, id: '00000000-0000-4000-8000-000000000002', versionNumber: 2 },
    bodies: [{ ...base.bodies[0], subject: 'Other editor' }]
};

it('rebases a clean cached editor onto the refreshed content and version ID', async () => {
    mocks.detail.mockReturnValue({ data: base });
    mocks.save.mockResolvedValue(fresh);
    const { rerender } = render(<Page />);
    const subject = screen.getByRole('textbox', { name: 'subject' });
    expect(subject).toHaveValue('Published');

    mocks.detail.mockReturnValue({ data: fresh });
    rerender(<Page />);

    expect(subject).toHaveValue('Other editor');
    fireEvent.change(subject, { target: { value: 'Follow-up edit' } });
    fireEvent.click(screen.getByRole('button', { name: 'saveVersion' }));
    await waitFor(() =>
        expect(mocks.save).toHaveBeenCalledWith(
            expect.objectContaining({
                expectedVersionId: fresh.version.id,
                bodies: [expect.objectContaining({ subject: 'Follow-up edit' })]
            })
        )
    );
});

it('retains the draft through a version refresh and submits its original base ID on conflict', async () => {
    mocks.detail.mockReturnValue({ data: base });
    mocks.save.mockRejectedValue(
        new ApiError('Conflict', {
            status: 409,
            body: { error: { reason: 'SCHEDULE_VERSION_CONFLICT' } }
        })
    );
    const { rerender } = render(<Page />);
    fireEvent.change(screen.getByRole('textbox', { name: 'subject' }), {
        target: { value: 'My draft' }
    });
    mocks.detail.mockReturnValue({ data: fresh });
    rerender(<Page />);
    fireEvent.click(screen.getByRole('button', { name: 'saveVersion' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('SCHEDULE_VERSION_CONFLICT');
    expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
            expectedVersionId: baseId,
            bodies: [expect.objectContaining({ subject: 'My draft' })]
        })
    );
    expect(screen.getByRole('textbox', { name: 'subject' })).toHaveValue('My draft');
});

it('labels the estimate with the simulated saved version and warns once the draft changes', async () => {
    mocks.detail.mockReturnValue({ data: base });
    mocks.simulate.mockResolvedValue({
        versionNumber: 1,
        excludedByMissingLocale: { total: 5, byLocale: { en: 5 } }
    });
    render(<Page />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'preview' }), {
        button: 0,
        ctrlKey: false
    });
    fireEvent.click(screen.getByRole('button', { name: 'simulate' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'editor' }), { button: 0, ctrlKey: false });

    expect(await screen.findByText('lastSavedAudience 1')).toBeVisible();
    expect(screen.queryByText('saveToUpdateEstimate')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'en' }));
    expect(screen.getByText('saveToUpdateEstimate')).toBeVisible();
    expect(screen.getByText('excluded_other 5')).toBeVisible();
    expect(mocks.simulate).toHaveBeenCalledOnce();
});

it('shows versions, statuses and warnings in history without loading each version body', () => {
    mocks.fetchVersion.mockReturnValue({});
    const run = { scheduleId: 'schedule', versionId: 'old-version', slotAt };
    mocks.runs.mockReturnValue({
        data: {
            pagination: { totalPages: 1 },
            items: [
                {
                    ...run,
                    id: 'sent',
                    versionNumber: 8,
                    status: 'sent',
                    warnings: ['locale_without_body:en']
                },
                { ...run, id: 'skipped', versionNumber: 3, status: 'skipped_empty', warnings: [] }
            ]
        }
    });
    render(
        <ScheduleHistory
            scheduleId="schedule"
            currentVersionId={null}
        />
    );

    const [, sent, skipped] = screen.getAllByRole('row');
    if (!sent || !skipped) throw new Error('Missing run rows');
    expect(
        within(sent)
            .getAllByRole('cell')
            .map((cell) => cell.textContent)
            .slice(1)
    ).toEqual(['sent', '—', '8', '1']);
    expect(
        within(skipped)
            .getAllByRole('cell')
            .map((cell) => cell.textContent)
            .slice(1)
    ).toEqual(['skipped_empty', '—', '3', '0']);
    expect(mocks.fetchVersion).not.toHaveBeenCalled();
});

it('shows recorded replacement and repeat items, warnings and locale campaign links', async () => {
    mocks.run.mockReturnValue({
        data: {
            run: {
                slotAt,
                versionNumber: 8,
                status: 'sent',
                warnings: ['locale_without_body:en'],
                report: {}
            },
            itemsByBlock: {
                'k-aaaa1111': [
                    { id: 'item', entityType: 'POST', entityId: 'replacement-id', isRepeat: true }
                ]
            },
            campaignIdsByLocale: { es: 'campaign', en: 'sent-campaign' },
            campaigns: [
                { locale: 'es', segmentKey: '', campaignId: 'campaign', status: 'sent' },
                {
                    locale: 'en',
                    segmentKey: 'a'.repeat(64),
                    campaignId: 'sent-campaign',
                    status: 'sent'
                },
                {
                    locale: 'en',
                    segmentKey: 'b'.repeat(64),
                    campaignId: 'cancelled-campaign',
                    status: 'cancelled'
                }
            ]
        }
    });
    render(<RunPage />);

    await waitFor(() => expect(screen.getByText('locale_without_body en')).toBeVisible());
    expect(screen.getByText('Nota de reemplazo')).toBeVisible();
    expect(screen.queryByText('replacement-id')).not.toBeInTheDocument();
    expect(screen.getByText('repeat')).toBeVisible();
    expect(screen.getByText('version 8')).toBeVisible();
    expect(screen.getByRole('link', { name: 'es' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'campaignSegment en 1' })).toHaveAttribute(
        'href',
        '/comunicacion/newsletter/campanas/sent-campaign'
    );
    expect(screen.getByRole('link', { name: 'campaignSegment en 2' })).toHaveAttribute(
        'href',
        '/comunicacion/newsletter/campanas/cancelled-campaign'
    );
    expect(
        screen.getByRole('link', { name: 'campaignSegment en 2' }).closest('li')
    ).toHaveTextContent('cancelled');
});
