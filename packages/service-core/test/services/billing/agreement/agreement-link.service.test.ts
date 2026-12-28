/**
 * HOS-3351 (AC-4.9, AC-4.19): the refusals of the agreement link service the database makes
 * unreachable (a second open link under the lock, a `DECREASE` version that is `OFFERED`), and
 * its permission gate, with a stubbed transaction.
 */
import { agreementLinkModel, agreementModel, partnerApplicationModel } from '@repo/db';
import { AGREEMENT_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const versionRows = vi.hoisted(() => ({ current: [] as unknown[] }));

vi.mock('@repo/db', async (importOriginal) => {
    const tx = { select: () => ({ from: () => ({ where: async () => versionRows.current }) }) };
    return {
        ...(await importOriginal<typeof import('@repo/db')>()),
        withTransaction: vi.fn(async (run: (client: unknown) => unknown) => run(tx))
    };
});
vi.mock('../../../../src/services/platformSettings/agreement-settings.reader', () => ({
    readAgreementDefaults: vi.fn(async () => AGREEMENT_DEFAULTS)
}));

import {
    issueAgreementLink,
    revokeAgreementLinksByStaff
} from '../../../../src/services/billing/agreement/agreement-link.service';

const NOW = new Date('2026-12-26T12:00:00.000Z');
const staff = {
    id: 'staff-1',
    roles: [],
    permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
};
const issue = (actor: typeof staff = staff) =>
    issueAgreementLink({
        actor,
        agreementId: 'agreement-1',
        now: NOW,
        siteUrl: 'https://hospeda.com.ar'
    });

/** The driver error as Drizzle wraps it: SQLSTATE and constraint live on `cause`. */
const uniqueViolation = (constraint?: string) =>
    Object.assign(new Error('Failed query'), { cause: { code: '23505', constraint } });

const insert = vi.spyOn(agreementLinkModel, 'insert');
const revoke = vi.spyOn(agreementLinkModel, 'revokeByVersion');
const lockAgreement = vi.spyOn(agreementModel, 'lockAgreement');

beforeEach(() => {
    vi.clearAllMocks();
    versionRows.current = [{ id: 'version-1', changeKind: 'INITIAL' }];
    lockAgreement.mockResolvedValue({ customerUserId: 'customer-1' } as never);
    vi.spyOn(agreementModel, 'lockVersions').mockResolvedValue([]);
    vi.spyOn(partnerApplicationModel, 'readAccountLocaleByUserId').mockResolvedValue('es');
    insert.mockResolvedValue(undefined);
    revoke.mockResolvedValue(0);
});

describe('issueAgreementLink with a stubbed insert (AC-4.19)', () => {
    it('answers 409 AGREEMENT_LINK_CONCURRENT_ISSUE when another link is already open', async () => {
        insert.mockRejectedValue(uniqueViolation('uq_agreement_link_open_agreement_version'));

        await expect(issue()).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_LINK_CONCURRENT_ISSUE'
        });
    });

    it.each([
        ['another unique constraint', uniqueViolation('agreement_link_token_hash_unique')],
        ['a unique violation that names none', uniqueViolation()],
        [
            'another failure on the same constraint name',
            Object.assign(new Error('Failed query'), {
                cause: { code: '23514', constraint: 'uq_agreement_link_open_agreement_version' }
            })
        ]
    ])('lets %s through untouched', async (_label, error) => {
        insert.mockRejectedValue(error);

        await expect(issue()).rejects.toBe(error);
    });
});

describe('agreement link gates', () => {
    it('refuses to issue or revoke without BILLING_MANAGE_AGREEMENTS, before any read', async () => {
        const actor = { ...staff, permissions: [] };

        await expect(issue(actor)).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(
            revokeAgreementLinksByStaff({ actor, agreementId: 'agreement-1', now: NOW })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });

        expect(lockAgreement).not.toHaveBeenCalled();
        expect(insert).not.toHaveBeenCalled();
        expect(revoke).not.toHaveBeenCalled();
    });

    it('refuses an offered DECREASE version (AC-4.9)', async () => {
        versionRows.current = [{ id: 'version-1', changeKind: 'DECREASE' }];

        await expect(issue()).rejects.toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
        expect(insert).not.toHaveBeenCalled();
    });

    it('refuses to issue or revoke on an agreement that does not exist', async () => {
        lockAgreement.mockResolvedValue(null);

        await expect(issue()).rejects.toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
        await expect(
            revokeAgreementLinksByStaff({ actor: staff, agreementId: 'agreement-1', now: NOW })
        ).rejects.toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
        expect(revoke).not.toHaveBeenCalled();
    });
});
