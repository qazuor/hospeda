/**
 * HOS-4463: when the tour seen-state cannot be read, nobody is taken out of the
 * page they are on and no modal opens. Runs the real seen-state query, the real
 * trigger, the real suppression gate and the real tour catalog.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TourAutoTrigger } from '@/components/tour/TourAutoTrigger';
import { WhatsNewAutoTrigger } from '@/components/whats-new/WhatsNewAutoTrigger';
import { validatedConfig } from '@/config/ia/validate';
import { useWelcomeTourPending } from '@/hooks/use-tours';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

const { navigate, startTour, fetchApi, whatsNewModal } = vi.hoisted(() => ({
    navigate: vi.fn(),
    startTour: vi.fn(),
    fetchApi: vi.fn(),
    whatsNewModal: vi.fn()
}));

vi.mock('@tanstack/react-router', () => ({
    useLocation: () => ({ pathname: '/catalogo/alojamientos/abc/edit' }),
    useRouter: () => ({ navigate })
}));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ user: { id: 'u1', roles: ['SUPER_ADMIN'] } })
}));
vi.mock('@/contexts/tour-context', () => ({
    useTour: () => ({ isRunning: false, startTour })
}));
vi.mock('@/hooks/use-whats-new', () => ({
    useWhatsNew: () => ({ items: [{ id: 'n1' }], isLoading: false })
}));
vi.mock('@/lib/whats-new/has-unseen-highlights', () => ({ hasUnseenHighlights: () => true }));
vi.mock('@/components/whats-new/WhatsNewModal', () => ({
    WhatsNewModal: ({ open }: { readonly open: boolean }) => {
        if (open) whatsNewModal();
        return null;
    }
}));

/** Same wiring as `AppLayout`. */
function Shell() {
    const { welcomeTourPending } = useWelcomeTourPending();
    return (
        <>
            <TourAutoTrigger />
            <WhatsNewAutoTrigger suppressed={welcomeTourPending} />
        </>
    );
}

const answer = (adminTours: Record<string, number>) => ({
    data: { success: true, data: { id: 'u1', settings: { onboarding: { adminTours } } } }
});
const everyTourSeen = Object.fromEntries(
    Object.values(validatedConfig.tours).map((tour) => [tour.id, tour.version])
);

function renderShell() {
    const queryClient = createTestQueryClient();
    render(
        <QueryClientProvider client={queryClient}>
            <Shell />
        </QueryClientProvider>
    );
    const status = () => queryClient.getQueryCache().getAll()[0]?.state.status;
    return { queryClient, status };
}

/** Lets effects and the double animation frame of the trigger run. */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));

const expectNothingOpened = () => {
    expect(navigate).not.toHaveBeenCalled();
    expect(startTour).not.toHaveBeenCalled();
    expect(whatsNewModal).not.toHaveBeenCalled();
};

beforeEach(() => {
    fetchApi.mockReset();
});

describe('tour seen-state that could not be read', () => {
    it('stays on the page and opens nothing when the read fails', async () => {
        fetchApi.mockRejectedValue(new TypeError('Failed to fetch'));
        const { status } = renderShell();
        await waitFor(() => expect(status()).toBe('error'));
        await settle();

        expectNothingOpened();
    });

    it('stays on the page and opens nothing when the answer has no settings', async () => {
        fetchApi.mockResolvedValue({ data: { success: true, data: null } });
        const { status } = renderShell();
        await waitFor(() => expect(status()).toBe('error'));
        await settle();

        expectNothingOpened();
    });

    it('stays on the page and opens nothing while it loads', async () => {
        fetchApi.mockReturnValue(new Promise(() => undefined));
        renderShell();
        await settle();

        expect(fetchApi).toHaveBeenCalled();
        expectNothingOpened();
    });

    it("opens What's New, and no tour, when the answer says every tour was seen", async () => {
        fetchApi.mockResolvedValue(answer(everyTourSeen));
        renderShell();
        await waitFor(() => expect(whatsNewModal).toHaveBeenCalled());
        await settle();

        expect(navigate).not.toHaveBeenCalled();
        expect(startTour).not.toHaveBeenCalled();
    });

    it('offers the welcome tour when the answer says it is pending', async () => {
        fetchApi.mockResolvedValue(answer({}));
        renderShell();
        await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/pendientes' }));
        await settle();

        expect(whatsNewModal).not.toHaveBeenCalled();
    });
});
