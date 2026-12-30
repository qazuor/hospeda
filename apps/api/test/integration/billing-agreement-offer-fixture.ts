import { getDb, users } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import {
    offerRequest,
    seedPrivatePlanVersion
} from '../../../../packages/service-core/test/integration/services/support/agreement-offer-fixtures';

/** Seeds an isolated customer and current private plan; no catalog seed is assumed. */
export async function seedAdminAgreementOfferRequest() {
    const userId = crypto.randomUUID();
    await getDb()
        .insert(users)
        .values({ id: userId, slug: userId, email: `${userId}@example.test` });
    const planVersionId = await seedPrivatePlanVersion(getDb(), {
        vertical: 'venue',
        paymentMethods: ['MANUAL']
    });
    return offerRequest({
        userId,
        lines: [{ vertical: VerticalEnum.VENUE, planVersionId }],
        items: ['Photo session', 'Newsletter banner']
    });
}
