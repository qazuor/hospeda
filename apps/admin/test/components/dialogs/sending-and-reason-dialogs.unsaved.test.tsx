/**
 * The dialogs that send an email or ask for a reason keep what was written when they
 * are dismissed by accident (HOS-3929, AC-F1-7.6).
 */
import { NewsletterScheduleSchema } from '@repo/schemas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { HostTradeCategoryGroupDialog } from '@/features/host-trade-categories/components/HostTradeCategoryGroupDialog';
import { LocationDuplicatesPage } from '@/features/location-duplicates/LocationDuplicatesPage';
import { LocationExceptionReasonDialog } from '@/features/location-exception-requests/components/LocationExceptionReasonDialog';
import { RejectReasonDialog } from '@/features/moderation-queue/components/RejectReasonDialog';
import { SuspendDeclarationDialog } from '@/routes/_authed/clientes/oficios/usos/-components/SuspendDeclarationDialog';
import { DirectEmailTestSendDialog } from '@/routes/_authed/comunicacion/correos/-components/DirectEmailTestSendDialog';
import { SendConfirmDialog } from '@/routes/_authed/comunicacion/newsletter/campanas/-components/SendConfirmDialog';
import { ScheduleControls } from '@/routes/_authed/comunicacion/newsletter/recurrentes/-components/ScheduleControls';

const mocks = vi.hoisted(() => ({
    save: vi.fn(async () => ({ dispatched: true, enqueued: 1 })),
    grant: vi.fn((_input: unknown, options: { onSuccess: () => void }) => options.onSuccess())
}));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    useNavigate: () => vi.fn()
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@/hooks/newsletter', () => ({
    useCampaignAudienceCount: () => ({ data: undefined }),
    useSendCampaign: () => ({ mutateAsync: mocks.save, isPending: false })
}));
vi.mock('@/hooks/newsletter/use-campaign-resolution', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/hooks/newsletter/use-campaign-resolution')>()),
    useCampaignResolution: () => ({})
}));
vi.mock('@/hooks/newsletter/use-newsletter-schedules', () => ({
    useScheduleControl: () => ({ mutateAsync: mocks.save, isPending: false }),
    useDuplicateSchedule: () => ({ mutateAsync: mocks.save, isPending: false })
}));
vi.mock('@/features/location-duplicates/hooks', () => ({
    useGrantLocationExceptionMutation: () => ({ mutate: mocks.grant, isPending: false }),
    useLocationDuplicatesQuery: ({ vertical }: { vertical: string }) => ({
        data: {
            total: 1,
            items:
                vertical === 'venues'
                    ? [{ locationKey: 'k', sameOwner: true, listings: [{ id: 'listing-1' }] }]
                    : []
        }
    })
}));

const ID = 'a5abf1e0-0000-4000-8000-000000000001';
const INSTANT = '2026-01-01T12:00:00Z';
const schedule = NewsletterScheduleSchema.parse({
    id: ID,
    name: 'Digest',
    state: 'active',
    frequency: 'daily',
    timeOfDayMinutes: 540,
    weekday: null,
    dayOfMonth: null,
    endsAt: null,
    maxEditions: null,
    currentVersionId: null,
    nextSlotAt: INSTANT,
    nextActionAt: INSTANT,
    skipNextRun: false,
    skipUntil: INSTANT,
    editionsSent: 0,
    activatedAt: INSTANT,
    pausedAt: null,
    endedAt: null,
    endedReason: null,
    duplicatedFromId: null,
    createdBy: ID,
    createdAt: INSTANT,
    updatedAt: INSTANT,
    deletedAt: null
});

interface HostProps {
    readonly open: boolean;
    readonly setOpen: (open: boolean) => void;
}

interface DialogCase {
    readonly name: string;
    readonly ui: (props: HostProps) => ReactNode;
    /** For the ones that open from a button of their own. */
    readonly opener?: string;
    readonly cancel: string;
    readonly save: string;
    readonly field: () => HTMLElement;
    readonly written: string;
}

const textbox = () => screen.getByRole('textbox');

const CASES: readonly DialogCase[] = [
    {
        name: 'LocationExceptionReasonDialog',
        ui: ({ open, setOpen }) => (
            <LocationExceptionReasonDialog
                cancelLabel="Cancel"
                confirmLabel="Confirm"
                description="Description"
                initialReason="The owner asked for it"
                invalidMessageKey="admin-entities.locationException.reasonInvalid"
                onOpenChange={setOpen}
                onSubmit={() => setOpen(false)}
                open={open}
                reasonLabel="Reason"
                schema={z.object({ reason: z.string().min(10) })}
                title="Title"
            />
        ),
        cancel: 'Cancel',
        save: 'Confirm',
        field: textbox,
        written: 'A food court with three venues'
    },
    {
        name: 'SuspendDeclarationDialog',
        ui: ({ open, setOpen }) => (
            <SuspendDeclarationDialog
                isPending={false}
                onConfirm={() => setOpen(false)}
                onOpenChange={setOpen}
                target={open ? { hostTradeId: ID, providerName: 'Ana', suspended: true } : null}
            />
        ),
        cancel: 'admin-pages.hostTradeUsages.usages.suspendDialog.cancel',
        save: 'admin-pages.hostTradeUsages.usages.suspendDialog.confirm',
        field: textbox,
        written: 'Declared work that was never done'
    },
    {
        name: 'DirectEmailTestSendDialog',
        ui: ({ open, setOpen }) => (
            <DirectEmailTestSendDialog
                defaultEmail="admin@example.com"
                isPending={false}
                onOpenChange={setOpen}
                onSubmit={() => setOpen(false)}
                open={open}
            />
        ),
        cancel: 'admin-direct-email.testSend.cancel',
        save: 'admin-direct-email.testSend.submit',
        field: textbox,
        written: 'other@example.com'
    },
    {
        name: 'ScheduleControls',
        ui: () => (
            <ScheduleControls
                canDuplicate={false}
                schedule={schedule}
            />
        ),
        opener: 'admin-pages.marketing.newsletter.schedules.skipUntil',
        cancel: 'admin-pages.marketing.newsletter.schedules.cancel',
        save: 'admin-pages.marketing.newsletter.schedules.save',
        field: () => screen.getByLabelText('admin-pages.marketing.newsletter.schedules.boundary'),
        written: '2026-01-03T08:30'
    },
    {
        name: 'RejectReasonDialog',
        ui: ({ open, setOpen }) => (
            <RejectReasonDialog
                hasFailed={false}
                isPending={false}
                onCancel={() => setOpen(false)}
                onClosed={() => {}}
                onConfirm={() => setOpen(false)}
                open={open}
                title="Reject"
            />
        ),
        cancel: 'admin-pages.moderationDecision.cancel',
        save: 'admin-pages.moderationDecision.reject',
        field: textbox,
        written: 'Blurry'
    },
    {
        name: 'HostTradeCategoryGroupDialog',
        ui: ({ open, setOpen }) =>
            open ? (
                <HostTradeCategoryGroupDialog
                    isPending={false}
                    mode="edit"
                    onOpenChange={setOpen}
                    onSubmit={async () => setOpen(false)}
                    row={
                        {
                            slug: 'group',
                            nameI18n: { es: 'Grupo', en: 'Group', pt: 'Grupo' },
                            displayWeight: 50,
                            lifecycleState: 'ACTIVE'
                        } as never
                    }
                />
            ) : null,
        cancel: 'admin-pages.hostTradeCategories.actions.cancel',
        save: 'admin-pages.hostTradeCategories.actions.save',
        field: () => screen.getByTestId('group-weight'),
        written: '70'
    },
    {
        name: 'LocationDuplicatesPage',
        ui: () => <LocationDuplicatesPage />,
        opener: 'admin-pages.locationDuplicates.grantException',
        cancel: 'admin-pages.locationDuplicates.dialog.cancel',
        save: 'admin-pages.locationDuplicates.dialog.confirm',
        field: textbox,
        written: 'A food court with three venues'
    }
];

const byName = (name: string) => screen.getByRole('button', { name });
const cancelIn = (name: string) => fireEvent.click(byName(name));
const pressEscape = () => fireEvent.keyDown(document, { key: 'Escape' });
const question = () => screen.queryByRole('alertdialog');

function show({ ui, opener }: Pick<DialogCase, 'ui' | 'opener'>) {
    function Host() {
        const [open, setOpen] = useState(true);
        return <>{ui({ open, setOpen })}</>;
    }
    render(<Host />);
    if (opener) fireEvent.click(byName(opener));
}

describe.each(CASES)('$name', (dialog) => {
    it.each([
        ['Cancel', () => cancelIn(dialog.cancel)],
        ['Escape', pressEscape]
    ])('should ask on %s, keep what was written and close once discarded', (_by, dismiss) => {
        show(dialog);
        fireEvent.change(dialog.field(), { target: { value: dialog.written } });

        dismiss();
        expect(question()).toBeInTheDocument();
        fireEvent.click(byName('admin-common.unsavedChanges.stay'));

        expect(question()).toBeNull();
        expect(dialog.field()).toHaveValue(
            dialog.field().getAttribute('type') === 'number'
                ? Number(dialog.written)
                : dialog.written
        );

        dismiss();
        fireEvent.click(byName('admin-common.unsavedChanges.leave'));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('should close without asking when nothing was written', () => {
        show(dialog);

        cancelIn(dialog.cancel);

        expect(question()).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('should close without asking after saving', async () => {
        show(dialog);
        fireEvent.change(dialog.field(), { target: { value: dialog.written } });

        fireEvent.click(byName(dialog.save));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(question()).toBeNull();
    });
});

describe('SendConfirmDialog', () => {
    const campaign = { id: ID, subject: 'Hola', localeFilter: 'all' } as never;

    function Host() {
        const [open, setOpen] = useState(true);
        return (
            <>
                <button
                    onClick={() => setOpen(true)}
                    type="button"
                >
                    Reopen
                </button>
                <SendConfirmDialog
                    campaign={campaign}
                    onOpenChange={setOpen}
                    open={open}
                />
            </>
        );
    }
    const softCap = () => within(screen.getByRole('dialog')).getByRole('switch');
    const cancel = () => cancelIn('admin-newsletter.campaigns.confirmSendCancel');

    it.each([
        ['Cancel', cancel],
        ['Escape', pressEscape]
    ])('should ask on %s once the limit is skipped, and keep the choice', (_by, dismiss) => {
        render(<Host />);
        fireEvent.click(softCap());

        dismiss();
        expect(question()).toBeInTheDocument();
        fireEvent.click(byName('admin-common.unsavedChanges.stay'));

        expect(softCap()).toBeChecked();
    });

    it('should close an untouched confirmation without asking', () => {
        render(<Host />);

        cancel();

        expect(question()).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('should close after sending without asking, and open clean the next time', async () => {
        render(<Host />);
        fireEvent.click(softCap());

        fireEvent.click(byName('admin-newsletter.campaigns.confirmSendButton'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(question()).toBeNull();

        fireEvent.click(byName('Reopen'));
        expect(softCap()).not.toBeChecked();
    });
});
