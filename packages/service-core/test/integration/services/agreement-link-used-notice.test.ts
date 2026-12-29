/** HOS-3372 (A3.35: AC-4.8): one mail to the account when the link drove the activated payer. */
import { emailOutbox, eq, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer';
import { closeServiceTestPool } from './helpers';
import {
    EMAIL,
    type LinkAuthorizeFixture,
    linkAuthorizeFixture
} from './support/agreement-link-authorize-fixtures';
import { abandonPayer } from './support/agreement-link-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());

const OTHER = 'other@example.test';

async function livePayerId(f: LinkAuthorizeFixture) {
    const live = (await f.payers()).find(({ status }) => status === 'PENDING_AUTHORIZATION');
    if (!live) throw new Error('No pending payer');
    return live.id;
}

async function activate(f: LinkAuthorizeFixture, payerId: string) {
    return activateAgreementPayer({ subscriptionId: payerId, now: f.clock.now() }, f.ports);
}

const linkUsedMails = async (f: LinkAuthorizeFixture) =>
    (await f.db.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, f.userId))).filter(
        ({ template }) => template === 'billing.agreement-link-used'
    );

describe('AC-4.8 the link drove the payment', () => {
    it('queues one mail to the account, in its own language, naming nobody who paid', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        const payerId = await livePayerId(f);
        expect(await linkUsedMails(f)).toEqual([]);
        expect(await activate(f, payerId)).toMatchObject({ activated: true });
        expect(await activate(f, payerId)).toMatchObject({ activated: false });
        const mails = await linkUsedMails(f);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.recipientEmail).toMatch(/^coverage-.*@example\.test$/);
        expect(mails[0]?.dedupKey).toContain(f.versionId);
        expect(mails[0]?.payload).toEqual({
            subscriptionId: payerId,
            // The link speaks Portuguese; the account does not.
            locale: 'es',
            agreement: expect.objectContaining({ tradeName: 'Costa Group' }),
            accountUnclaimed: false,
            authorizedOn: '2026-12-26'
        });
        const text = JSON.stringify(mails[0]);
        expect(text).not.toContain(EMAIL);
        expect(text).not.toContain(f.link.token);
    });

    it('follows a replacement made through the link', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        const first = await livePayerId(f);
        await f.viaLink(OTHER);
        const second = await livePayerId(f);
        expect(second).not.toBe(first);
        await activate(f, second);
        const mails = await linkUsedMails(f);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ subscriptionId: second });
    });

    it('is queued when the link is used again for a payer made from My account', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        await f.viaSession(OTHER);
        const second = await livePayerId(f);
        await f.viaLink(null);
        await activate(f, second);
        expect(await linkUsedMails(f)).toHaveLength(1);
    });
});

describe('AC-4.8 no mail', () => {
    it('when only My account authorized, with a link never pressed', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaSession();
        expect(await activate(f, await livePayerId(f))).toMatchObject({ activated: true });
        expect(await linkUsedMails(f)).toEqual([]);
    });

    it('when My account replaced the payer the link made', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        await f.viaSession(OTHER);
        await activate(f, await livePayerId(f));
        expect(await linkUsedMails(f)).toEqual([]);
    });

    it('when My account made a new payer after the one of the link was abandoned', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        await abandonPayer(await livePayerId(f));
        await f.viaSession(OTHER);
        await activate(f, await livePayerId(f));
        expect(await linkUsedMails(f)).toEqual([]);
    });

    it('when the payer of the link never activates', async () => {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        const payerId = await livePayerId(f);
        await abandonPayer(payerId);
        expect(await activate(f, payerId)).toMatchObject({ activated: false });
        expect(await linkUsedMails(f)).toEqual([]);
        const [row] = await f.db.select().from(subscriptions).where(eq(subscriptions.id, payerId));
        expect(row?.status).toBe('ABANDONED');
    });
});
