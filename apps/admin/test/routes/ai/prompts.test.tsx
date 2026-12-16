import { trans } from '@repo/i18n';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

const { mutateAsync } = vi.hoisted(() => ({ mutateAsync: vi.fn(async () => undefined) }));

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: unknown) => options
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => trans.es[key] })
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/features/ai-settings', async () => {
    const { FEATURE_LABELS } = await import('@/features/ai-settings/types');
    const data = [
        {
            id: '2',
            version: 2,
            content: 'Active instructions',
            rules: '',
            isActive: true,
            createdAt: '2026-01-01'
        },
        {
            id: '1',
            version: 1,
            content: 'Original instructions',
            rules: 'Guardrail',
            isActive: false,
            createdAt: '2026-01-01'
        }
    ];
    return {
        FEATURE_LABELS,
        useAiPromptsQuery: (feature: string) => ({
            data: feature.startsWith('search_') ? data : []
        }),
        useCreateAiPromptMutation: () => ({ mutateAsync, isPending: false })
    };
});

const { Route } = await import('../../../src/routes/_authed/ai/prompts');
const Page = (Route as unknown as { component: ComponentType }).component;

describe('listing search prompt editors', () => {
    it('lists both verticals and supports saving and restoring their prompt versions', async () => {
        render(<Page />);

        expect(screen.getByText('Búsqueda de locales')).toBeInTheDocument();
        expect(screen.getByText('Búsqueda de experiencias')).toBeInTheDocument();
        const [venue, experience] = screen.getAllByDisplayValue('Active instructions');
        if (!venue || !experience) throw new Error('Missing listing search prompt fields');
        fireEvent.change(venue, { target: { value: 'Edited venue instructions' } });
        const save = screen.getAllByRole('button', { name: 'Guardar como nueva versión' });
        const restore = screen.getAllByRole('button', { name: 'Activar' });
        if (!save[3] || !restore[1]) throw new Error('Missing listing search prompt controls');
        fireEvent.click(save[3]);
        fireEvent.click(restore[1]);

        await waitFor(() => {
            expect(mutateAsync).toHaveBeenNthCalledWith(1, {
                feature: 'search_venue',
                content: 'Edited venue instructions',
                rules: undefined,
                isActive: true
            });
            expect(mutateAsync).toHaveBeenNthCalledWith(2, {
                feature: 'search_experience',
                content: 'Original instructions',
                rules: 'Guardrail',
                isActive: true
            });
        });
    });
});
