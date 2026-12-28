/** A live `COMPLEMENTO` subscription and the addon that says what it covers. */
import { addonInstances, type DrizzleClient, subscriptions } from '@repo/db';
import { seedCoverageAddon, seedCoverageAddonProduct } from './coverage-fixtures.ts';

/** A live `COMPLEMENTO` subscription, without anchoring it to an addon product. */
export async function seedComplement(
    tx: DrizzleClient,
    input: { readonly userId: string; readonly status?: string }
) {
    const [row] = await tx
        .insert(subscriptions)
        .values({
            userId: input.userId,
            class: 'COMPLEMENTO',
            vertical: 'venue',
            paymentMethod: 'CARD',
            status: input.status ?? 'ACTIVE',
            createdAt: new Date('2026-10-01T10:00:00.000Z')
        })
        .returning({ id: subscriptions.id });
    if (!row) throw new Error('complement fixture missing');
    return row.id;
}

/** Anchors a complement to an addon of the given scope, sold for venues, over `targetId`. */
export async function seedScopedAddon(
    tx: DrizzleClient,
    input: {
        readonly ownerId: string;
        readonly scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';
        readonly complementSubscriptionId: string;
        readonly targetId: string | null;
        readonly status?: string;
    }
) {
    const { addonId, versionIds } = await seedCoverageAddon(tx, {
        versions: [{ validity: 'WHILE_SUBSCRIPTION_ALIVE', scopeType: input.scopeType }]
    });
    const versionId = versionIds[0];
    if (!versionId) throw new Error('addon version fixture missing');
    const { productId } = await seedCoverageAddonProduct(tx, {
        addonId,
        versionId,
        compatibleVerticals: ['venue']
    });
    await tx.insert(addonInstances).values({
        productId,
        addonVersionId: versionId,
        ownerId: input.ownerId,
        targetId: input.targetId,
        status: input.status ?? 'ACTIVE',
        startsAt: new Date('2026-10-03T10:00:00.000Z'),
        endsAt: null,
        complementSubscriptionId: input.complementSubscriptionId,
        createdAt: new Date('2026-10-03T09:00:00.000Z')
    });
    return versionId;
}
