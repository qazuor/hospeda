/**
 * HOS-4547 (A8.5): the event half of the readiness reevaluation. A coverage change reevaluates
 * that customer, never holds the emitter back and never throws into it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { reevaluate, onCoverageChanged, unsubscribe, logError } = vi.hoisted(() => ({
    reevaluate: vi.fn(),
    onCoverageChanged: vi.fn(),
    unsubscribe: vi.fn(),
    logError: vi.fn()
}));

vi.mock('@repo/service-core', () => ({ reevaluateAgreementReadiness: reevaluate }));
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ billing: { onCoverageChanged } })
}));
vi.mock('../../src/routes/billing-subscription/before-cancel-notice', () => ({
    beforeCancelNotice: {}
}));
vi.mock('../../src/utils/clock', () => ({ getClock: () => ({ clock: {} }) }));
vi.mock('../../src/utils/payment-provider', () => ({ getPaymentProvider: () => ({}) }));
vi.mock('../../src/utils/logger', () => ({ apiLogger: { error: logError } }));

const { drainAgreementReadiness, subscribeAgreementReadiness } = await import(
    '../../src/utils/agreement-readiness/coverage-listener'
);

const event = (userId: string) => ({
    userId,
    vertical: 'venue',
    sourceType: 'SUBSCRIPTION',
    change: 'CHANGED'
});
const listener = () =>
    onCoverageChanged.mock.calls[0]?.[0] as (value: ReturnType<typeof event>) => unknown;

beforeEach(() => {
    onCoverageChanged.mockReturnValue(unsubscribe);
    reevaluate.mockResolvedValue(undefined);
});
afterEach(async () => {
    await drainAgreementReadiness();
    vi.clearAllMocks();
});

describe('subscribeAgreementReadiness (HOS-4547)', () => {
    it('reevaluates the customer whose coverage changed', async () => {
        const stop = subscribeAgreementReadiness();

        listener()(event('customer-1'));
        await drainAgreementReadiness();

        expect(reevaluate).toHaveBeenCalledTimes(1);
        expect(reevaluate).toHaveBeenCalledWith(
            { customerUserId: 'customer-1' },
            expect.anything()
        );
        stop();
    });

    it('returns to the emitter at once, and drain waits for the running reevaluation', async () => {
        const stop = subscribeAgreementReadiness();
        let finish: () => void = () => undefined;
        reevaluate.mockReturnValueOnce(
            new Promise<void>((resolve) => {
                finish = resolve;
            })
        );

        expect(listener()(event('customer-1'))).toBeUndefined();
        let drained = false;
        const drain = drainAgreementReadiness().then(() => {
            drained = true;
        });
        await Promise.resolve();
        expect(drained).toBe(false);
        finish();
        await drain;
        expect(drained).toBe(true);
        stop();
    });

    it('logs a failure without throwing, and serves the next event', async () => {
        const stop = subscribeAgreementReadiness();
        reevaluate.mockRejectedValueOnce(new Error('db down'));

        expect(() => listener()(event('customer-1'))).not.toThrow();
        await drainAgreementReadiness();
        listener()(event('customer-2'));
        await drainAgreementReadiness();

        expect(logError).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'customer-1' }),
            expect.any(String)
        );
        expect(reevaluate).toHaveBeenLastCalledWith(
            { customerUserId: 'customer-2' },
            expect.anything()
        );
        stop();
    });

    it('subscribes once and removes the listener on stop', () => {
        const stop = subscribeAgreementReadiness();
        subscribeAgreementReadiness();

        expect(onCoverageChanged).toHaveBeenCalledTimes(1);
        stop();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
});
