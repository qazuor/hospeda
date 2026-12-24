import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { notify, onCoverageChanged, unsubscribe } = vi.hoisted(() => ({
    notify: vi.fn(),
    onCoverageChanged: vi.fn(),
    unsubscribe: vi.fn()
}));

vi.mock('../../src/services/billing-addon/redundant-addons-notice', () => ({
    notifyRedundantAddons: notify
}));
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ billing: { onCoverageChanged } })
}));

const { subscribeRedundantAddonsNotice } = await import(
    '../../src/utils/redundant-addons/coverage-listener'
);

type Listener = (event: {
    userId: string;
    vertical: string;
    sourceType: string;
    change: string;
}) => void;

function listener(): Listener {
    return onCoverageChanged.mock.calls[0]?.[0] as Listener;
}

beforeEach(() => {
    onCoverageChanged.mockReturnValue(unsubscribe);
});
afterEach(() => {
    vi.clearAllMocks();
});

describe('subscribeRedundantAddonsNotice (HOS-3205)', () => {
    it('re-checks the owner after a subscription change', () => {
        const stop = subscribeRedundantAddonsNotice();

        listener()({
            userId: 'owner-1',
            vertical: 'venue',
            sourceType: 'SUBSCRIPTION',
            change: 'CHANGED'
        });

        expect(notify).toHaveBeenCalledWith({ userId: 'owner-1', trigger: 'PLAN_CHANGE' });
        stop();
    });

    it.each([
        'TRIAL',
        'COURTESY',
        'GRANT',
        'BASE',
        'ADDON'
    ])('ignores a %s change', (sourceType) => {
        const stop = subscribeRedundantAddonsNotice();

        listener()({ userId: 'owner-1', vertical: 'venue', sourceType, change: 'ADDED' });

        expect(notify).not.toHaveBeenCalled();
        stop();
    });

    it('subscribes once and removes the listener on stop', () => {
        const stop = subscribeRedundantAddonsNotice();
        subscribeRedundantAddonsNotice();

        expect(onCoverageChanged).toHaveBeenCalledTimes(1);
        stop();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
});
