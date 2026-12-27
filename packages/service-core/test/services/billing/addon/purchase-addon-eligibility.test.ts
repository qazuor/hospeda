/** HOS-3585 (AC-7.3, AC-7.7): a vertical a live agreement covers takes no add-ons. */
import type { DrizzleClient, SelectAddonProduct } from '@repo/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePurchaseTitle } from '../../../../src/services/billing/addon/purchase-addon-eligibility';
import type { PurchaseAddonPorts } from '../../../../src/services/billing/addon/purchase-addon-ports';

const mocks = vi.hoisted(() => ({ findLiveAgreementVerticals: vi.fn() }));
vi.mock('../../../../src/services/billing/agreement/live-agreement-child-reads', () => ({
    findLiveAgreementVerticals: mocks.findLiveAgreementVerticals
}));

const ownerId = crypto.randomUUID();
const targetId = crypto.randomUUID();

/** Answers each `select` of the resolution in order; anything after that reads no rows. */
function stubTx(answers: readonly (readonly unknown[])[]): DrizzleClient {
    const pending = [...answers];
    return {
        select: () => {
            const rows = pending.shift() ?? [];
            const chain: Record<string, unknown> = {};
            for (const step of ['from', 'where', 'for', 'limit'])
                chain[step] = () => Object.assign(Promise.resolve(rows), chain);
            return chain;
        }
    } as unknown as DrizzleClient;
}

function resolve(input: {
    readonly scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';
    readonly compatible: readonly string[];
    /** Vertical of the listing or the subscription the add-on is bought for. */
    readonly targetVertical?: string;
    readonly titled?: readonly string[];
}) {
    const { scopeType, titled = [] } = input;
    const hasLiveAnchor = vi.fn(async ({ vertical }: { vertical: string }) =>
        titled.includes(vertical)
    );
    const ports = {
        listing: async () => ({ ownerId, vertical: input.targetVertical, acceptsFeature: true }),
        addonEligibility: async () => ({ eligible: true }),
        liveAnchors: { hasLiveAnchor }
    } as unknown as PurchaseAddonPorts;
    const saleable = [{ retiredAt: null }];
    const result = resolvePurchaseTitle(
        {
            tx: stubTx(
                scopeType === 'VERTICAL_SUBSCRIPTION'
                    ? [saleable, [{ vertical: input.targetVertical }]]
                    : [saleable]
            ),
            ownerId,
            product: {
                id: crypto.randomUUID(),
                versionId: crypto.randomUUID(),
                compatibleVerticals: input.compatible
            } as unknown as SelectAddonProduct,
            scopeType,
            targetId: scopeType === 'USER' ? null : targetId
        },
        ports
    );
    return { result, hasLiveAnchor };
}

beforeEach(() => {
    mocks.findLiveAgreementVerticals.mockReset().mockResolvedValue([]);
});

describe('add-on with a destination in one vertical', () => {
    it.each([
        'LISTING',
        'VERTICAL_SUBSCRIPTION'
    ] as const)('refuses a %s destination of an agreement vertical before reading the title', async (scopeType) => {
        mocks.findLiveAgreementVerticals.mockResolvedValue(['venue']);

        const { result, hasLiveAnchor } = resolve({
            scopeType,
            compatible: ['venue'],
            targetVertical: 'venue',
            titled: ['venue']
        });

        await expect(result).resolves.toEqual({ reason: 'AGREEMENT_ADDONS_NOT_AVAILABLE' });
        expect(hasLiveAnchor).not.toHaveBeenCalled();
        expect(mocks.findLiveAgreementVerticals).toHaveBeenCalledWith(
            expect.objectContaining({ userId: ownerId })
        );
    });

    it.each([
        'LISTING',
        'VERTICAL_SUBSCRIPTION'
    ] as const)('keeps selling a %s destination of another vertical', async (scopeType) => {
        mocks.findLiveAgreementVerticals.mockResolvedValue(['venue']);

        const { result } = resolve({
            scopeType,
            compatible: ['venue', 'accommodation'],
            targetVertical: 'accommodation',
            titled: ['accommodation']
        });

        await expect(result).resolves.toEqual({ vertical: 'accommodation' });
    });
});

describe('account-wide add-on (AC-7.7)', () => {
    it('skips the agreement vertical and takes the title of another one', async () => {
        mocks.findLiveAgreementVerticals.mockResolvedValue(['venue']);

        const { result } = resolve({
            scopeType: 'USER',
            compatible: ['venue', 'accommodation'],
            titled: ['venue', 'accommodation']
        });

        await expect(result).resolves.toEqual({ vertical: 'accommodation' });
    });

    it('answers the agreement refusal when no other vertical has a title', async () => {
        mocks.findLiveAgreementVerticals.mockResolvedValue(['venue']);

        const { result } = resolve({
            scopeType: 'USER',
            compatible: ['venue', 'accommodation'],
            titled: ['venue']
        });

        await expect(result).resolves.toEqual({ reason: 'AGREEMENT_ADDONS_NOT_AVAILABLE' });
    });

    it('keeps NO_VALID_TITLE when nothing was skipped', async () => {
        mocks.findLiveAgreementVerticals.mockResolvedValue(['experience']);

        const { result } = resolve({ scopeType: 'USER', compatible: ['venue', 'accommodation'] });

        await expect(result).resolves.toEqual({ reason: 'NO_VALID_TITLE' });
    });
});
