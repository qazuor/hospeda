/**
 * HOS-3241: the experience create page must send explicit pricing fields.
 */
import { render } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { EntityCreatePageBaseProps } from '@/components/entity-pages/EntityCreatePageBase';
import { Route } from '@/routes/_authed/experiences/new';

const { mutateAsync, captured } = vi.hoisted(() => ({
    mutateAsync: vi.fn(),
    captured: {} as { props?: unknown }
}));

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: unknown) => ({ options }),
    useNavigate: () => vi.fn()
}));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/components/entity-pages', () => ({
    EntityCreatePageBase: (props: unknown) => {
        captured.props = props;
        return null;
    }
}));
vi.mock('@/features/experience', () => ({
    createExperienceConsolidatedConfig: vi.fn(),
    useCreateExperienceMutation: () => ({ mutateAsync, isPending: false })
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));
vi.mock('@/lib/factories', () => ({
    createErrorComponent: () => () => null,
    createPendingComponent: () => () => null
}));

describe('/experiences/new', () => {
    it('sends null pricing for a price-on-request experience', async () => {
        const Page = (Route as unknown as { options: { component: ComponentType } }).options
            .component;
        render(<Page />);
        const { createMutation } = captured.props as EntityCreatePageBaseProps;

        await createMutation.mutateAsync({ name: 'Kayak', isPriceOnRequest: true });

        expect(mutateAsync).toHaveBeenCalledWith({
            name: 'Kayak',
            isPriceOnRequest: true,
            priceFrom: null,
            priceUnit: null
        });
    });
});
