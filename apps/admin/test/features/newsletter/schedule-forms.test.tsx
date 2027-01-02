import pages from '@repo/i18n/locales/es/admin-pages.json';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import {
    ScheduleEditor,
    ScheduleNameForm,
    ScheduleRecurrenceForm
} from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/ScheduleForms';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/routes/_authed/comunicacion/newsletter/recurrentes/-components/SoftCapWarning', () => ({
    SoftCapWarning: () => null
}));
vi.mock('@/components/newsletter/RichTextEditor', () => ({ RichTextEditor: () => null }));

const copy = pages.marketing.newsletter.schedules;
const ID = '00000000-0000-4000-8000-000000000001';
const schedule = {
    id: ID,
    name: 'Semanal',
    frequency: 'weekly',
    timeOfDayMinutes: 570,
    weekday: 2,
    dayOfMonth: null,
    endsAt: null,
    maxEditions: null
} as never;
const version = {
    id: ID,
    scheduleId: ID,
    versionNumber: 1,
    createdBy: ID,
    createdAt: new Date(),
    sendMode: 'auto',
    contentType: 'offers',
    softCapPolicy: 'respect',
    enabledLocales: ['es', 'en'],
    catchUpWindowHours: 12,
    reviewWindowHours: null,
    blocks: []
} as never;
const bodies = [
    {
        id: ID,
        versionId: ID,
        createdAt: new Date(),
        locale: 'es',
        subject: 'Asunto',
        publicName: 'Nombre',
        bodyJson: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
        }
    }
] as never;

const renderWithClient = (ui: ReactElement) =>
    render(<QueryClientProvider client={createTestQueryClient()}>{ui}</QueryClientProvider>);
const control = (name: string) => document.querySelector(`[name="${name}"]`) as HTMLInputElement;
const type = (name: string, value: string) =>
    fireEvent.change(control(name), { target: { value } });
const click = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));
const edit = (save: (value: unknown) => Promise<never>) =>
    renderWithClient(
        <ScheduleEditor
            mode="edit"
            disabled={false}
            schedule={schedule}
            version={version}
            bodies={bodies}
            save={save}
        />
    );
const serverFailure = () => new ApiError('boom', { status: 500 });

beforeAll(() => {
    // A browser far from Argentina: the schedule hour must not be converted.
    vi.stubEnv('TZ', 'Asia/Tokyo');
});
afterAll(() => {
    vi.unstubAllEnvs();
});
beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

describe('schedule version', () => {
    it('opens the language with the refused field, focuses it and sends nothing', async () => {
        const save = vi.fn();
        edit(save);
        type('bodies.es.subject', '');
        click(copy.saveVersion);
        await waitFor(() => expect(control('bodies.es.subject')).toHaveFocus());
        expect(control('bodies.es.subject')).toHaveAccessibleDescription(copy.invalid);
        expect(save).not.toHaveBeenCalled();
    });

    it('keeps what was written on a rejection and sends the expected version', async () => {
        const save = vi.fn().mockRejectedValue(serverFailure());
        edit(save);
        type('bodies.es.subject', 'Otro asunto');
        click(copy.saveVersion);
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(control('bodies.es.subject').value).toBe('Otro asunto');
        expect(save).toHaveBeenCalledWith(
            expect.objectContaining({
                expectedVersionId: ID,
                catchUpWindowHours: 12,
                bodies: [expect.objectContaining({ locale: 'es', subject: 'Otro asunto' })]
            })
        );
    });
});

describe('schedule recurrence', () => {
    const setup = () =>
        renderWithClient(
            <ScheduleRecurrenceForm
                schedule={schedule}
                canManage
            />
        );

    it('refuses an empty time on its control', async () => {
        setup();
        type('time', '');
        click(copy.saveRecurrence);
        await waitFor(() => expect(control('time')).toHaveFocus());
        expect(control('time')).toHaveAttribute('aria-invalid', 'true');
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('sends the Buenos Aires hour whatever the browser zone is', async () => {
        vi.mocked(fetchApi).mockRejectedValue(serverFailure());
        setup();
        expect(new Date().getTimezoneOffset()).toBe(-540);
        type('time', '23:45');
        click(copy.saveRecurrence);
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(control('time').value).toBe('23:45');
        expect(vi.mocked(fetchApi).mock.calls[0]?.[0].body).toMatchObject({
            recurrence: { frequency: 'weekly', timeOfDayMinutes: 1425, weekday: 2 },
            endsAt: null,
            maxEditions: null
        });
    });
});

describe('schedule name', () => {
    it('refuses an empty name and sends the written one', async () => {
        vi.mocked(fetchApi).mockRejectedValue(serverFailure());
        renderWithClient(<ScheduleNameForm schedule={schedule} />);
        type('name', '');
        click(copy.rename);
        await waitFor(() => expect(control('name')).toHaveFocus());
        expect(fetchApi).not.toHaveBeenCalled();
        type('name', 'Mensual');
        click(copy.rename);
        await waitFor(() => expect(fetchApi).toHaveBeenCalledOnce());
        expect(vi.mocked(fetchApi).mock.calls[0]?.[0].body).toEqual({ name: 'Mensual' });
        expect(control('name').value).toBe('Mensual');
    });
});
