/** Fixture of authorizing through a signed link (HOS-3362). */
import { eq, subscriptions } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { vi } from 'vitest';
import { authorizeAgreement } from '../../../../src/services/billing/agreement/authorize-agreement.service';
import { agreementFixtureNow } from '../agreement-fixtures';
import { getServiceTestDb } from '../helpers';
import { offered } from './agreement-dry-run-fixtures';
import { agreementClock } from './agreement-lifecycle-fixtures';
import { seedLink } from './agreement-link-fixtures';

export const EMAIL = 'Payer@example.test';

/** An offered CARD agreement with one open link and the fake provider with all its lies on. */
export async function linkAuthorizeFixture(options: Parameters<typeof offered>[1] = {}) {
    const db = getServiceTestDb();
    const offer = await db.transaction((tx) => offered(tx, options));
    const clock = agreementClock(agreementFixtureNow);
    const provider = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
    const beforeCancel = vi.fn(async () => 'SENT' as const);
    const ports = {
        provider,
        clock,
        siteUrl: 'https://example.test',
        beforeCancelNotice: { beforeCancel }
    };
    const link = await seedLink({ versionId: offer.versionId, customerUserId: offer.userId });
    const create = provider.authorize.bind(provider);
    const authorize = vi.spyOn(provider, 'authorize');
    const rows = () =>
        db.select().from(subscriptions).where(eq(subscriptions.userId, offer.userId));
    const payers = async () => (await rows()).filter(({ class: kind }) => kind === 'ACUERDO');
    /** `null` sends no email: an `undefined` argument would take the default. */
    const viaLink = (payerEmail: string | null = EMAIL, token = link.token) =>
        authorizeAgreement(
            { via: { kind: 'LINK', token }, payerEmail: payerEmail ?? undefined },
            ports
        );
    const viaSession = (payerEmail: string | undefined = EMAIL) =>
        authorizeAgreement(
            {
                agreementId: offer.agreementId,
                versionId: offer.versionId,
                via: { kind: 'SESSION', actorUserId: offer.userId },
                payerEmail
            },
            ports
        );
    return {
        ...offer,
        db,
        clock,
        provider,
        beforeCancel,
        ports,
        link,
        create,
        authorize,
        rows,
        payers,
        viaLink,
        viaSession
    };
}
export type LinkAuthorizeFixture = Awaited<ReturnType<typeof linkAuthorizeFixture>>;
