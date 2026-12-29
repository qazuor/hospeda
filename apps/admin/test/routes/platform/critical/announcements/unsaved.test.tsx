/** HOS-3930: the announcement pages ask about a draft, never about their own save. */
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route as edit } from '@/routes/_authed/platform/critical/announcements/$id_.edit';
import { Route as create } from '@/routes/_authed/platform/critical/announcements/new';

const ID = '11111111-1111-4111-8111-111111111111';
const mocks = vi.hoisted(() => ({
    mutate: vi.fn(),
    guard: undefined as undefined | { isDirty: () => boolean; isSaving: () => boolean }
}));

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: unknown) => ({ options, useParams: () => ({ id: ID }) }),
    redirect: vi.fn(),
    useNavigate: () => vi.fn(),
    Link: () => null
}));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: (props: NonNullable<typeof mocks.guard>) => {
        mocks.guard = props;
        return null;
    }
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-platform-setting', () => ({
    usePlatformSetting: () => ({
        isLoading: false,
        data: {
            row: {
                value: [
                    {
                        id: ID,
                        text: { es: 'Hola', en: 'Hello', pt: 'Olá' },
                        variant: 'info',
                        dismissible: true
                    }
                ]
            }
        }
    }),
    useUpdatePlatformSetting: () => ({ mutate: mocks.mutate, isPending: false })
}));

type SaveOptions = { readonly onSuccess: () => void; readonly onError: () => void };

describe.each([
    { name: 'create', route: create },
    { name: 'edit', route: edit }
])('announcement $name page', ({ route }) => {
    beforeEach(() => {
        mocks.mutate.mockReset();
        mocks.guard = undefined;
    });

    it('protects a draft, lets its save leave and protects it again if the save fails', () => {
        const Page = (route as unknown as { options: { component: ComponentType } }).options
            .component;
        const { container } = render(<Page />);
        expect(mocks.guard?.isDirty()).toBe(false);

        for (const id of ['textEs', 'textEn', 'textPt']) {
            const input = container.querySelector(`#${id}`);
            if (!input) throw new Error(`${id} not found`);
            fireEvent.change(input, { target: { value: 'Draft' } });
        }
        expect(mocks.guard?.isDirty()).toBe(true);
        expect(mocks.guard?.isSaving()).toBe(false);

        fireEvent.submit(screen.getByTestId('announcement-form'));
        expect(mocks.mutate).toHaveBeenCalledTimes(1);
        expect(mocks.guard?.isSaving()).toBe(true);

        (mocks.mutate.mock.calls[0]?.[1] as SaveOptions).onError();
        expect(mocks.guard?.isSaving()).toBe(false);
    });
});
