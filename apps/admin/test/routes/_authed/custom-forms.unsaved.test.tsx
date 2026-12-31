import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import {
    type ComponentType,
    type ReactNode,
    type Ref,
    useEffect,
    useImperativeHandle,
    useRef,
    useState
} from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RichTextEditorHandle, TiptapDocument } from '@/components/newsletter/RichTextEditor';
import { Route as campaign } from '@/routes/_authed/comunicacion/newsletter/campanas/new';
import { Route as schedule } from '@/routes/_authed/comunicacion/newsletter/recurrentes/new';
import { Route as postTag } from '@/routes/_authed/contenido/etiquetas/blog/$id_.edit';
import { Route as internalTag } from '@/routes/_authed/contenido/etiquetas/internas/new';
import { Route as moderation } from '@/routes/_authed/plataforma/moderacion/terminos/$id_.edit';
import { renderWithProviders } from '../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({
    mutate: vi.fn(),
    arrival: vi.fn(),
    attempt: (to: string) => {
        mocks.arrival(to);
    }
}));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    createFileRoute: () => (options: unknown) => ({ options, useParams: () => ({ id: '1' }) }),
    useNavigate:
        () =>
        ({ to }: { to: string }) =>
            mocks.attempt(to),
    useBlocker: ({
        shouldBlockFn
    }: {
        shouldBlockFn: (event: {
            current: { pathname: string };
            next: { pathname: string };
        }) => boolean;
    }) => {
        const [target, setTarget] = useState<string>();
        mocks.attempt = (to) => {
            if (shouldBlockFn({ current: { pathname: '/form' }, next: { pathname: to } })) {
                setTarget(to);
            } else {
                mocks.arrival(to);
            }
        };
        return {
            status: target ? 'blocked' : 'idle',
            reset: () => setTarget(undefined),
            proceed: () => {
                mocks.arrival(target);
                setTarget(undefined);
            }
        };
    },
    Link: ({ children }: { children: ReactNode }) => <span>{children}</span>
}));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key, tn: (key: string) => key })
}));
vi.mock('@/features/content-moderation/hooks/useModerationTermQuery', () => ({
    useModerationTermDetail: () => ({
        data: { term: 'Original', kind: 'word', category: 'spam', severity: 0.9, enabled: true }
    }),
    useUpdateModerationTerm: () => ({ mutateAsync: mocks.mutate, isPending: false })
}));
vi.mock('@/hooks/use-internal-tags', () => ({
    useCreateInternalTag: () => ({ mutateAsync: mocks.mutate, isPending: false })
}));
vi.mock('@/hooks/use-post-tags', () => ({
    usePostTag: () => ({
        data: { name: 'Original', slug: 'original', color: 'RED', lifecycleState: 'ACTIVE' }
    }),
    useUpdatePostTag: () => ({ mutateAsync: mocks.mutate, isPending: false })
}));
vi.mock('@/hooks/newsletter', () => {
    const mutation = () => ({ mutateAsync: mocks.mutate, isPending: false });
    return {
        useCreateCampaign: mutation,
        useUpdateCampaign: mutation,
        useTestSendCampaign: mutation,
        useCancelCampaign: mutation,
        useSendCampaign: mutation
    };
});
vi.mock('@/hooks/newsletter/use-newsletter-schedules', () => ({
    useCreateSchedule: () => ({ mutateAsync: mocks.mutate }),
    useScheduleConfig: () => ({ data: { softCapDays: 7 } })
}));
vi.mock('@/routes/_authed/comunicacion/newsletter/campanas/-components/CampaignPreview', () => ({
    CampaignPreview: () => null
}));
vi.mock('@/components/newsletter/RichTextEditor', () => ({
    RichTextEditor: ({
        ref,
        onChange
    }: {
        ref?: Ref<RichTextEditorHandle>;
        onChange: (doc: TiptapDocument) => void;
    }) => {
        const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
        const flush = () => {
            if (timer.current === undefined) return;
            clearTimeout(timer.current);
            timer.current = undefined;
            onChange({
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }]
            });
        };
        useEffect(() => () => clearTimeout(timer.current), []);
        useImperativeHandle(ref, () => ({
            flush,
            hasPendingChanges: () => timer.current !== undefined
        }));
        return (
            <button
                type="button"
                onClick={() => {
                    timer.current = setTimeout(flush, 200);
                }}
            >
                Type body
            </button>
        );
    }
}));

const scheduleKey = 'admin-pages.marketing.newsletter.schedules';
const dialog = () => screen.queryByRole('alertdialog');
const change = ({ input, value }: { input: HTMLElement; value: string }) =>
    fireEvent.change(input, { target: { value } });

const screens = [
    {
        name: 'moderation term',
        Page: moderation.options.component,
        field: () => screen.getByLabelText('content-moderation.terms.form.termLabel'),
        initial: 'Original'
    },
    {
        name: 'campaign',
        Page: campaign.options.component,
        field: () => screen.getByTestId('campaign-title-input'),
        initial: '',
        prepare: () =>
            change({ input: screen.getByTestId('campaign-subject-input'), value: 'Subject' }),
        submit: () => fireEvent.click(screen.getByTestId('save-draft-btn'))
    },
    {
        name: 'schedule',
        Page: schedule.options.component,
        field: () => screen.getByLabelText(`${scheduleKey}.name`),
        initial: '',
        prepare: () => {
            change({
                input: screen.getByLabelText(`${scheduleKey}.contentTypeLabel`),
                value: 'offers'
            });
            change({ input: screen.getByLabelText(`${scheduleKey}.subject`), value: 'Subject' });
            change({ input: screen.getByLabelText(`${scheduleKey}.publicName`), value: 'Sender' });
            fireEvent.click(screen.getByRole('button', { name: 'Type body' }));
        },
        submit: () => fireEvent.click(screen.getByRole('button', { name: `${scheduleKey}.create` }))
    },
    {
        name: 'internal tag',
        Page: internalTag.options.component,
        field: () => screen.getByRole('textbox', { name: /Nombre/ }),
        initial: ''
    },
    {
        name: 'post tag',
        Page: postTag.options.component,
        field: () => screen.getByRole('textbox', { name: /Nombre/ }),
        initial: 'Original'
    }
];

function renderPage({ Page }: { Page?: ComponentType }) {
    if (!Page) throw new Error('Expected a route component');
    return renderWithProviders(<Page />);
}

describe('custom form navigation', () => {
    beforeEach(() => {
        mocks.mutate.mockReset().mockResolvedValue({ id: 'new-id', schedule: { id: 'new-id' } });
        mocks.arrival.mockClear();
        mocks.attempt = (to) => {
            mocks.arrival(to);
        };
    });

    it.each(screens)('$name: lets clean and reverted forms leave, but asks about a draft', ({
        Page,
        field,
        initial
    }) => {
        renderPage({ Page });
        const input = field();
        expect(input).toHaveValue(initial);
        act(() => mocks.attempt('/list'));
        expect(mocks.arrival).toHaveBeenCalledWith('/list');
        expect(dialog()).not.toBeInTheDocument();
        mocks.arrival.mockClear();

        change({ input, value: 'Draft' });
        act(() => mocks.attempt('/list'));
        expect(dialog()).toBeInTheDocument();
        expect(mocks.arrival).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'admin-common.unsavedChanges.stay' }));
        expect(input).toHaveValue('Draft');
        change({ input, value: initial });
        act(() => mocks.attempt('/list'));
        expect(mocks.arrival).toHaveBeenCalledWith('/list');
    });

    it.each(
        screens
    )('$name: retains a failed draft, then saves and redirects without asking', async ({
        Page,
        field,
        prepare,
        submit
    }) => {
        mocks.mutate.mockRejectedValueOnce(new Error('Save failed'));
        const view = renderPage({ Page });
        const input = field();
        change({ input, value: 'Draft' });
        prepare?.();
        const save =
            submit ??
            (() => {
                const form = view.container.querySelector('form');
                if (!form) throw new Error('Expected a form');
                fireEvent.submit(form);
            });
        save();
        await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1));
        await waitFor(() => {
            act(() => mocks.attempt('/list'));
            expect(dialog()).toBeInTheDocument();
        });
        expect(input).toHaveValue('Draft');
        expect(mocks.arrival).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'admin-common.unsavedChanges.stay' }));
        await waitFor(() =>
            expect(view.container.querySelector('button:disabled')).not.toBeInTheDocument()
        );

        save();
        await waitFor(() => expect(mocks.arrival).toHaveBeenCalledOnce());
        expect(mocks.mutate).toHaveBeenCalledTimes(2);
        expect(dialog()).not.toBeInTheDocument();
    });

    it.each([
        { name: 'campaign', Page: campaign.options.component },
        { name: 'schedule', Page: schedule.options.component }
    ])('$name: asks even before a body edit reaches the debounced draft', ({ Page }) => {
        renderPage({ Page });
        fireEvent.click(screen.getByRole('button', { name: 'Type body' }));
        act(() => mocks.attempt('/list'));
        expect(dialog()).toBeInTheDocument();
        expect(mocks.arrival).not.toHaveBeenCalled();
    });
});
