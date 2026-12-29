import {
    agreements,
    agreementVersions,
    asc,
    eq,
    inArray,
    platformSettings,
    subscriptions
} from '@repo/db';
import type { AgreementCreateRequest, VerticalEnum as V } from '@repo/schemas';
import { vi } from 'vitest';
import {
    type AgreementOfferPorts,
    createAgreementOffer
} from '../../../../src/services/billing/agreement/agreement-offer.service.js';
import { agreementFixtureNow } from '../agreement-fixtures.js';
import { getServiceTestDb } from '../helpers.js';
import { agreementStaff, seedPrivatePlanVersion } from './agreement-offer-fixtures.js';
import { seedCoverageUser } from './coverage-fixtures.js';

const customers: string[] = [];
export const createCustomerAccount = vi.fn();
/** A CARD offer touches neither: any call is a failure of the case. */
export const untouchedProvider = new Proxy({} as AgreementOfferPorts['provider'], {
    get: (_target, property) => () => {
        throw new Error(`The offer called the provider: ${String(property)}`);
    }
});
const ports: AgreementOfferPorts = {
    clock: { now: () => agreementFixtureNow },
    createCustomerAccount,
    provider: untouchedProvider,
    beforeCancelNotice: { beforeCancel: async () => 'SENT' }
};

/** Closes what each case committed, so no other file of this worker reads a live agreement. */
export async function cleanOffers(): Promise<void> {
    vi.restoreAllMocks();
    createCustomerAccount.mockReset();
    const ids = customers.splice(0);
    const db = getServiceTestDb();
    await db.delete(platformSettings).where(eq(platformSettings.key, 'billing.paidSignupsFreeze'));
    if (ids.length === 0) return;
    await db
        .update(subscriptions)
        .set({ status: 'CANCELLED', graceStartedAt: null, graceEndsAt: null, serviceEndsAt: null })
        .where(inArray(subscriptions.userId, ids));
    await db
        .update(agreements)
        .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: agreementFixtureNow })
        .where(inArray(agreements.customerUserId, ids));
}

/** Has {@link cleanOffers} close what a case committed for that account. */
export function trackCustomer(userId: string): void {
    customers.push(userId);
}

/** A customer and the staff member who offers. */
export async function people() {
    const db = getServiceTestDb();
    const { userId } = await seedCoverageUser(db);
    const { userId: staffId } = await seedCoverageUser(db);
    customers.push(userId);
    return { userId, actor: agreementStaff(staffId) };
}

/** A line of that vertical over a private plan version of its own. */
export async function lineOf(vertical: V) {
    return {
        vertical,
        planVersionId: await seedPrivatePlanVersion(getServiceTestDb(), { vertical })
    };
}

/** Everything the offer writes for a customer. */
export async function written(userId: string) {
    const db = getServiceTestDb();
    const rows = await db
        .select()
        .from(agreements)
        .where(eq(agreements.customerUserId, userId))
        .orderBy(asc(agreements.id));
    const versions = await db
        .select({ version: agreementVersions })
        .from(agreementVersions)
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .where(eq(agreements.customerUserId, userId))
        .orderBy(asc(agreementVersions.id));
    return { agreements: rows, versions: versions.map(({ version }) => version) };
}

/** Offers as that actor, with the fixture clock unless the case moves it. */
export const offer = (
    actor: ReturnType<typeof agreementStaff>,
    request: AgreementCreateRequest,
    clock = ports.clock,
    overrides: Partial<AgreementOfferPorts> = {}
) => createAgreementOffer({ actor, request }, { ...ports, clock, ...overrides });
