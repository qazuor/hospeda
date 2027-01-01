import {
    addonInstances,
    type DrizzleClient,
    eq,
    events,
    hostTradeCategories,
    hostTradeCategoryGroups,
    hostTrades,
    partners,
    partnerTypes,
    plans,
    refunds,
    rHostTradeCategory
} from '@repo/db';
import type { EntityRef } from '@repo/schemas';
import { seedAccommodation, seedEvent, seedExperience, seedPost, seedVenue } from '../helpers.js';
import { seedOrphanProduct } from './addon-orphan-fixtures.js';
import { creditedPayment, manualPaymentWithCoverage } from './refund-fixtures.js';

const uid = () => crypto.randomUUID().slice(0, 8);

/** A provider with two trades, plus another one with its own. */
export async function seedHostTrade(tx: DrizzleClient, destinationId: string): Promise<string> {
    const [group] = await tx
        .insert(hostTradeCategoryGroups)
        .values({ slug: `g-${uid()}`, nameI18n: { es: 'Grupo', en: 'Group', pt: 'Grupo' } })
        .returning();
    const categories = await tx
        .insert(hostTradeCategories)
        .values(
            [
                { es: 'Plomería', weight: 20 },
                { es: 'Gas', weight: 10 }
            ].map(({ es, weight }) => ({
                slug: `c-${uid()}`,
                groupId: group?.id as string,
                displayWeight: weight,
                nameI18n: { es, en: `${es} en`, pt: `${es} pt` }
            }))
        )
        .returning();
    const id = crypto.randomUUID();
    await tx.insert(hostTrades).values({
        id,
        slug: `t-${uid()}`,
        name: 'Plomería López',
        contact: '123',
        benefit: '10%',
        destinationId
    });
    // Another provider with another trade: its categories must not leak into the first one.
    const other = crypto.randomUUID();
    await tx.insert(hostTrades).values({
        id: other,
        slug: `t-${uid()}`,
        name: 'Otro',
        contact: '123',
        benefit: '10%',
        destinationId
    });
    await tx
        .insert(rHostTradeCategory)
        .values([
            ...categories.map((category) => ({ hostTradeId: id, categoryId: category.id })),
            { hostTradeId: other, categoryId: categories[1]?.id as string }
        ]);
    return id;
}

/** One row of every type. The billing ones are committed by their fixtures. */
export async function seedEveryEntityRefType(tx: DrizzleClient) {
    const credited = await creditedPayment(12500);
    const manual = await manualPaymentWithCoverage();
    const lodging = await seedAccommodation(tx);
    const venue = await seedVenue(tx);
    const experience = await seedExperience(tx);
    const event = await seedEvent(tx);
    await tx
        .update(events)
        .set({ date: { start: new Date('2026-12-05T15:00:00.000Z'), precision: 'EXACT' as never } })
        .where(eq(events.id, event.eventId));
    const post = await seedPost(tx);
    const hostTrade = await seedHostTrade(tx, lodging.destinationId);
    const [type] = await tx
        .insert(partnerTypes)
        .values({ slug: `pt-${uid()}`, nameI18n: { es: 'Bodega', en: 'Winery', pt: 'Vinícola' } })
        .returning();
    const [partner] = await tx
        .insert(partners)
        .values({ slug: `p-${uid()}`, name: 'Bodega Sur', typeId: type?.id })
        .returning();
    const [refund] = await tx
        .insert(refunds)
        .values({
            paymentId: credited.payment.id,
            amount: 5000,
            reason: 'REVOCATION',
            status: 'REQUESTED'
        })
        .returning();
    const product = await seedOrphanProduct(tx, {
        scopeType: 'USER',
        compatibleVerticals: ['accommodation']
    });
    const [addon] = await tx
        .insert(addonInstances)
        .values({
            productId: product.productId,
            addonVersionId: product.versionId,
            ownerId: lodging.userId,
            status: 'ACTIVE',
            createdAt: new Date('2026-12-06T15:00:00.000Z')
        })
        .returning();
    const [plan] = await tx
        .insert(plans)
        .values({
            vertical: 'accommodation',
            family: 'SINGLE',
            slug: `pl-${uid()}`,
            name: 'Plan de prueba'
        })
        .returning();
    return {
        credited,
        manual,
        ids: {
            accommodation: lodging.accommodationId,
            experience: experience.experienceId,
            venue: venue.venueId,
            destination: lodging.destinationId,
            event: event.eventId,
            post: post.postId,
            user: lodging.userId,
            hostTrade,
            partner: partner?.id as string,
            subscription: credited.fixture.started.subscriptionId,
            addonInstance: addon?.id as string,
            payment: credited.payment.id,
            manualPayment: manual.manual.id,
            refund: refund?.id as string,
            plan: plan?.id as string
        } satisfies Record<EntityRef['type'], string>
    };
}
