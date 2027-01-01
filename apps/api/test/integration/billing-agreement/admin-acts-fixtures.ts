import {
    agreementVersionItems,
    agreementVersionLines,
    agreementVersions,
    asc,
    eq,
    getDb,
    providerLinks,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { type AgreementVersionTerms, PermissionEnum } from '@repo/schemas';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { offered } from '../../../../../packages/service-core/test/integration/services/support/agreement-dry-run-fixtures';
import { initApp } from '../../../src/app';
import { injectClock, systemClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders } from '../billing-subscription/revocation-route-fixtures';

/** Real HTTP and PostgreSQL harness for agreement administrative acts. */
export function adminAgreementHarness() {
    const staffId = crypto.randomUUID();
    const now = new Date();
    const clock = { now: () => new Date(now) };
    let app: ReturnType<typeof initApp>;
    const provider = new FakePaymentProvider({
        clock,
        idNamespace: crypto.randomUUID(),
        honestAbout: [
            { lie: 'M1', why: 'Create the fixture authorization before exercising the HTTP act.' }
        ]
    });
    return {
        staffId,
        now,
        clock,
        provider,
        async setup() {
            await testDb.setup();
            validateApiEnv();
            await getDb()
                .insert(users)
                .values({ id: staffId, slug: staffId, email: `${staffId}@example.test` });
            injectClock({ clock });
            injectPaymentProvider({ provider });
            app = initApp({ clock, paymentProvider: provider });
        },
        async teardown() {
            injectClock({ clock: systemClock });
            await testDb.teardown();
        },
        async post(path: string, body?: unknown, actorId: string = staffId, permission = true) {
            const response = await app.request(`/api/v1/admin/billing/agreements/${path}`, {
                method: 'POST',
                headers: actorHeaders({
                    id: actorId,
                    role: 'ADMIN',
                    permissions: [
                        PermissionEnum.ACCESS_PANEL_ADMIN,
                        ...(permission ? [PermissionEnum.BILLING_MANAGE_AGREEMENTS] : [])
                    ]
                }),
                ...(body === undefined ? {} : { body: JSON.stringify(body) })
            });
            return {
                status: response.status,
                cache: response.headers.get('Cache-Control'),
                json: await response.json()
            };
        },
        offer: () => getDb().transaction((tx) => offered(tx, { current: true })),
        pending: () =>
            getDb().transaction((tx) =>
                seedAgreement({ tx, state: 'PENDING', amountMinor: 900000 })
            ),
        async active(paymentMethod: 'CARD' | 'MANUAL' = 'CARD') {
            const f = await getDb().transaction((tx) =>
                seedAgreement({ tx, paymentMethod, amountMinor: 900000 })
            );
            await getDb()
                .update(subscriptions)
                .set({ nextChargeAt: new Date(now.getTime() + 30 * 86400000) })
                .where(eq(subscriptions.id, f.payerId));
            if (paymentMethod === 'CARD') {
                const { authorizationId } = await provider.authorize({
                    reference: f.payerId,
                    reason: 'Agreement fixture',
                    amount: { amountMinor: 900000, currency: 'ARS' },
                    cadence: { everyMonths: 1 },
                    returnUrl: 'https://example.test/return'
                });
                await provider.approve({ authorizationId });
                await getDb().insert(providerLinks).values({
                    subscriptionId: f.payerId,
                    provider: 'MERCADO_PAGO',
                    providerId: authorizationId
                });
            }
            return f;
        }
    };
}

/** Read only the fixture's own version terms, including ordered free items. */
export async function adminTerms(
    versionId: string,
    changes: Partial<AgreementVersionTerms> = {}
): Promise<AgreementVersionTerms> {
    const db = getDb();
    const [v] = await db
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.id, versionId));
    if (!v) throw new Error('Missing fixture version');
    const lines = await db
        .select({
            vertical: agreementVersionLines.vertical,
            planVersionId: agreementVersionLines.planVersionId
        })
        .from(agreementVersionLines)
        .where(eq(agreementVersionLines.agreementVersionId, versionId));
    const items = await db
        .select()
        .from(agreementVersionItems)
        .where(eq(agreementVersionItems.agreementVersionId, versionId))
        .orderBy(asc(agreementVersionItems.position));
    return {
        paymentMethod: v.paymentMethod,
        cycle: v.cycle,
        amountMinor: v.amountMinor,
        graceDays: v.graceDays,
        lines,
        items: items.map((x) => x.text),
        ...changes
    } as AgreementVersionTerms;
}

/** Read versions only for the current fixture. */
export const adminVersions = (agreementId: string) =>
    getDb()
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.agreementId, agreementId))
        .orderBy(asc(agreementVersions.versionNumber));
