/** A replacement that names an offer no longer pending is refused before any lock is taken. */
import { describe, expect, it, vi } from 'vitest';
import { publishAgreementVersion } from '../../../../src/services/billing/agreement/publish-agreement-version.service.js';

const transaction = vi.hoisted(() => vi.fn(async () => undefined));
const offered = vi.hoisted(() => vi.fn());

vi.mock('@repo/db', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    getDb: () => ({ transaction })
}));
vi.mock('../../../../src/services/billing/agreement/assert-agreement-version-actor.js', () => ({
    readAgreementForVersionAct: async ({ terms }: { terms: unknown }) => ({
        agreement: { status: 'ACTIVE', customerUserId: 'customer' },
        terms
    })
}));
vi.mock('../../../../src/services/billing/agreement/read-offered-version.js', () => ({
    readOfferedVersion: offered,
    readLiveVersionPayer: async () => null
}));

describe('publishAgreementVersion with a named offer', () => {
    it.each([
        ['there is no pending offer', null],
        ['another offer is pending', { id: 'other' }]
    ])('refuses without locking when %s', async (_name, current) => {
        offered.mockResolvedValue({ offered: current, versions: [] });

        const act = publishAgreementVersion(
            {
                actor: {} as never,
                agreementId: 'agreement',
                terms: { paymentMethod: 'CARD', lines: [] } as never,
                replacingVersionId: 'seen'
            },
            {} as never
        );

        await expect(act).rejects.toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
        expect(transaction).not.toHaveBeenCalled();
    });
});
