/**
 * @file ComposeForm.render-budget.test.tsx
 * HOS-3960 (AC-F1-9.14): typing the subject of a loaded direct email has a fixed render
 * budget and goes quiet afterwards.
 *
 * Apart from `ComposeForm.test.tsx` because that file replaces the editor and the hooks with
 * stubs, and a stub cannot loop. Here both are the real ones, over a stubbed API. The crash
 * seen in production has NOT been reproduced: this pins the healthy cost, it is not the
 * regression test of a fix.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ComposeForm } from '@/routes/_authed/comunicacion/correos/-components/ComposeForm';

const BODY = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
};

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    fetchApi
}));
// Same identities on every render, like the real ones: a new `t` each time is not the form's doing.
vi.mock('@/hooks/use-translations', () => {
    const translations = {
        t: (key: string) => key,
        tPlural: (key: string) => key,
        locale: 'es'
    };
    return { useTranslations: () => translations };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ user: { email: 'operator@x.com' } })
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => true }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
// The form hands it a new prop on each render, so it renders exactly when the form does.
const formRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: () => {
        formRenders.count += 1;
        return null;
    },
    UnsavedChangesConfirmation: () => null
}));

describe('ComposeForm — typing the subject (HOS-3960, AC-F1-9.14)', () => {
    /** Measured healthy cost: one form render per letter. The budget is three. */
    const MAX_RENDERS_PER_LETTER = 3;
    const SUBJECT = 'Propuesta de alianza';
    const EMAILS = ['a', 'b', 'c', 'd', 'e'].map((name) => `${name}@x.com`);
    const TEMPLATE = {
        id: 'tpl-1',
        name: 'Alianza',
        subject: '',
        bodyJson: BODY
    };
    const pause = (ms: number) =>
        act(async () => {
            await new Promise((resolve) => setTimeout(resolve, ms));
        });

    /** The real editor, hooks and preview over a stubbed API, with five recipients and a body. */
    async function renderLoadedForm() {
        fetchApi.mockImplementation(async ({ path }: { readonly path: string }) => {
            if (path.includes('/preview')) {
                return { data: { data: { subject: '', html: '<p>x</p>' } } };
            }
            if (path.includes('/check-recipients')) return { data: { data: { suppressed: [] } } };
            return {
                data: {
                    data: {
                        items: [TEMPLATE],
                        pagination: { page: 1, pageSize: 100, total: 1, totalPages: 1 }
                    }
                }
            };
        });
        const commits = { count: 0 };
        render(
            <QueryClientProvider client={new QueryClient()}>
                <Profiler
                    id="compose"
                    onRender={() => {
                        commits.count += 1;
                    }}
                >
                    <ComposeForm />
                </Profiler>
            </QueryClientProvider>
        );
        await screen.findByRole('option', { name: TEMPLATE.name });
        fireEvent.change(screen.getByLabelText('admin-direct-email.compose.templateLabel'), {
            target: { value: TEMPLATE.id }
        });
        const recipient = screen.getByLabelText('admin-direct-email.compose.recipientsLabel');
        for (const email of EMAILS) {
            fireEvent.change(recipient, { target: { value: email } });
            fireEvent.keyDown(recipient, { key: 'Enter' });
        }
        await screen.findByTitle('admin-direct-email.compose.previewFrameTitle');
        await pause(300);
        return { commits };
    }

    it('stays within three renders per letter and stops rendering after the last one', async () => {
        const { commits } = await renderLoadedForm();
        const input = screen.getByLabelText('admin-direct-email.compose.subjectLabel');
        expect(SUBJECT).toHaveLength(20);
        expect(
            screen.getByRole('textbox', { name: 'admin-direct-email.compose.bodyAriaLabel' })
        ).toHaveTextContent('Hola');

        const rendersBefore = formRenders.count;
        for (let length = 1; length <= SUBJECT.length; length += 1) {
            fireEvent.change(input, { target: { value: SUBJECT.slice(0, length) } });
        }
        const typed = formRenders.count - rendersBefore;
        expect(typed).toBeGreaterThanOrEqual(SUBJECT.length);
        expect(typed).toBeLessThanOrEqual(SUBJECT.length * MAX_RENDERS_PER_LETTER);

        // The form itself: nothing after the last letter, not even when the preview answers.
        const rendersAfterTyping = formRenders.count;
        await pause(500);
        expect(formRenders.count).toBe(rendersAfterTyping);

        // The whole screen: once the preview has answered, no part of it keeps rendering.
        await pause(500);
        const commitsAtRest = commits.count;
        await pause(500);
        expect(commits.count).toBe(commitsAtRest);
        expect(formRenders.count).toBe(rendersAfterTyping);
    });
});
