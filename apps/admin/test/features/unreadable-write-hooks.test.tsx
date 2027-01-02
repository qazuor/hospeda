/**
 * A write that answers 200 with nothing readable fails as uncertain, so no screen can take it
 * for done (HOS-4614).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCancelSubscriptionMutation } from '@/features/billing-cancellation/hooks/useSubscriptionCancellation';
import { useRevokeSubscriptionMutation } from '@/features/billing-revocation/hooks/useSubscriptionRevocation';
import { venueHooks } from '@/features/venue/hooks/useVenueQuery';
import { useModerateAccommodationReviewReply } from '@/hooks/use-accommodation-review-reply-moderation';
import { useModerateListingReviewReply } from '@/hooks/use-listing-review-reply-moderation';
import { isApiContractError } from '@/lib/errors';

const id = '10000000-0000-4000-8000-000000000001';

const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

const writes: Readonly<Record<string, () => () => Promise<unknown>>> = {
    'cancelling a subscription': () => {
        const act = useCancelSubscriptionMutation();
        return () => act.mutateAsync({ subscriptionId: id, expectedOrigin: 'ACTIVE' });
    },
    'revoking a subscription': () => {
        const act = useRevokeSubscriptionMutation();
        return () => act.mutateAsync({ subscriptionId: id, expectedPaymentId: id });
    },
    'moderating a review': () => {
        const act = venueHooks.useModerateReviewMutation();
        return () => act.mutateAsync({ reviewId: id, decision: 'APPROVED' });
    },
    'moderating a reply of a venue': () => {
        const act = useModerateListingReviewReply('venue');
        return () => act.mutateAsync({ id, decision: 'APPROVED' });
    },
    'moderating a reply': () => {
        const act = useModerateAccommodationReviewReply();
        return () => act.mutateAsync({ id, decision: 'APPROVED' });
    }
};

beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'http://api.test');
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

it.each(Object.entries(writes))('%s is uncertain on an unreadable 200', async (_name, hook) => {
    const send = vi.fn(async () => new Response('<html></html>', { status: 200 }));
    vi.stubGlobal('fetch', send);
    const { result } = renderHook(hook, { wrapper });

    await expect(result.current()).rejects.toSatisfy(isApiContractError);
    expect(send).toHaveBeenCalledOnce();
});
