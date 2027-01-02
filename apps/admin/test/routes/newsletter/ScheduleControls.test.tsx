import { NewsletterScheduleSchema, NewsletterScheduleStateEnum } from '@repo/schemas';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { ScheduleControls } from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/ScheduleControls';

const mocks = vi.hoisted(() => ({
    apply: vi.fn(),
    duplicate: vi.fn(),
    navigate: vi.fn(),
    toast: vi.fn()
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ locale: 'en', t: (key: string) => key.split('.').at(-1) })
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: mocks.toast }) }));
vi.mock('@/hooks/newsletter/use-newsletter-schedules', () => ({
    useScheduleControl: () => ({ mutateAsync: mocks.apply, isPending: false }),
    useDuplicateSchedule: () => ({ mutateAsync: mocks.duplicate, isPending: false })
}));

afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});

const id = 'a5abf1e0-0000-4000-8000-000000000001';
const instant = '2026-01-01T12:00:00Z';
const schedule = NewsletterScheduleSchema.parse({
    id,
    name: 'Digest',
    state: 'active',
    frequency: 'daily',
    timeOfDayMinutes: 540,
    weekday: null,
    dayOfMonth: null,
    endsAt: null,
    maxEditions: null,
    currentVersionId: null,
    nextSlotAt: instant,
    nextActionAt: instant,
    skipNextRun: false,
    skipUntil: instant,
    editionsSent: 0,
    activatedAt: instant,
    pausedAt: null,
    endedAt: null,
    endedReason: null,
    duplicatedFromId: null,
    createdBy: id,
    createdAt: instant,
    updatedAt: instant,
    deletedAt: null
});

it('submits an exclusive local skip boundary and asks before ending; an ended template only offers duplication', async () => {
    mocks.apply.mockResolvedValue(undefined);
    const { rerender } = render(
        <ScheduleControls
            schedule={schedule}
            canDuplicate
        />
    );

    fireEvent.click(screen.getByRole('button', { name: 'skipUntil' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('boundary')).toHaveValue('2026-01-01T09:00');
    fireEvent.change(within(dialog).getByLabelText('boundary'), {
        target: { value: '2026-01-03T08:30' }
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.apply).toHaveBeenLastCalledWith({
        action: 'skip-until',
        until: '2026-01-03T08:30:00-03:00'
    });

    fireEvent.click(screen.getByRole('button', { name: 'end' }));
    expect(mocks.apply).toHaveBeenCalledTimes(1);
    expect(screen.getByText('endDescription')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'confirmEnd' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.apply).toHaveBeenLastCalledWith({ action: 'end' });

    rerender(
        <ScheduleControls
            schedule={{ ...schedule, state: NewsletterScheduleStateEnum.ENDED }}
            canDuplicate
        />
    );
    expect(screen.getAllByRole('button')).toEqual([
        screen.getByRole('button', { name: 'duplicate' })
    ]);
});

it('translates the API conflict reason after a lifecycle race', async () => {
    mocks.apply.mockRejectedValue(
        new ApiError('Unexpected backend text', {
            status: 409,
            body: { error: { reason: 'SCHEDULE_ENDED' } }
        })
    );
    render(
        <ScheduleControls
            schedule={schedule}
            canDuplicate
        />
    );

    fireEvent.click(screen.getByRole('button', { name: 'pause' }));

    await waitFor(() =>
        expect(mocks.toast).toHaveBeenCalledWith({ variant: 'error', message: 'SCHEDULE_ENDED' })
    );
});

it('offers Duplicate inside the end confirmation only with permission and does not end the original', async () => {
    mocks.duplicate.mockResolvedValue({ schedule: { id: 'copy' } });
    const { rerender } = render(
        <ScheduleControls
            schedule={schedule}
            canDuplicate={false}
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'end' }));
    expect(
        within(screen.getByRole('dialog')).queryByRole('button', { name: 'duplicate' })
    ).toBeNull();

    rerender(
        <ScheduleControls
            schedule={schedule}
            canDuplicate
        />
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'duplicate' }));

    await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith(
            expect.objectContaining({ params: { scheduleId: 'copy' } })
        )
    );
    expect(mocks.apply).not.toHaveBeenCalled();
});

it('names the schedule in the end confirmation', () => {
    render(
        <ScheduleControls
            schedule={schedule}
            canDuplicate
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'end' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Digest');
});
