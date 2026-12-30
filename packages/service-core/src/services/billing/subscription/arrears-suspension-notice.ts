import type { SelectSubscription } from '@repo/db';
import {
    addonInstances,
    addonProducts,
    addons,
    addonVersions,
    and,
    asc,
    eq,
    getDb,
    gt,
    isNull,
    ne,
    or,
    planCatalogModel,
    promoRedemptions,
    sql,
    subscriptions,
    touristVipModel
} from '@repo/db';
import { z } from 'zod';
import { readAgreementNoticeSubject } from '../agreement/agreement-notice-subject';

const DAY_MS = 86_400_000;

/**
 * What the arrears suspension notice says (AC:B7:30, `B/19` §4 row 10): the
 * vertical, how to come back (by payment method), whether the person loses the
 * Tourist VIP benefits their plan gave them, the one-time addons whose days run
 * out while suspended, and whether a promo is lost on the way back. Plain JSON
 * (no `Date`): it travels in the outbox `payload`.
 */
export const ArrearsSuspensionNoticeContentSchema = z.strictObject({
    vertical: z.string().min(1),
    paymentMethod: z.enum(['CARD', 'MANUAL']),
    touristVipLost: z.boolean(),
    oneTimeAddons: z.array(
        z.strictObject({
            name: z.string().min(1),
            remainingDays: z.number().int().positive()
        })
    ),
    promoLost: z.boolean()
});

/** The content of the arrears suspension notice; see {@link ArrearsSuspensionNoticeContentSchema}. */
export interface ArrearsSuspensionNoticeContent {
    readonly vertical: string;
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly touristVipLost: boolean;
    readonly oneTimeAddons: readonly {
        readonly name: string;
        readonly remainingDays: number;
    }[];
    readonly promoLost: boolean;
}

/** The facts the notice is built from, as read for one suspended row. */
export interface ArrearsSuspensionNoticeFacts {
    readonly vertical: string;
    readonly paymentMethod: 'CARD' | 'MANUAL';
    /** The suspended row's plan version declares `inheritsTouristVip`. */
    readonly versionInheritsTouristVip: boolean;
    /** Another title-emitting row of the same user still inherits Tourist VIP. */
    readonly anotherTitleInheritsTouristVip: boolean;
    /** Live one-time addons of the user compatible with the row's vertical. */
    readonly oneTimeAddons: readonly { readonly name: string; readonly endsAt: Date }[];
    /** A redemption on this subscription still has charges left (or is forever). */
    readonly hasLivePromo: boolean;
    readonly now: Date;
}

/**
 * Pure part of the notice: turns the read facts into its content. A manual
 * payer never loses a promo (there is no amount promo on manual, `B/14` §2.5);
 * an addon's remaining days round up, in epoch milliseconds.
 *
 * @param input - The facts read for the suspended row
 * @returns The notice content
 */
export function buildArrearsSuspensionNoticeContent(
    input: ArrearsSuspensionNoticeFacts
): ArrearsSuspensionNoticeContent {
    const nowMs = input.now.getTime();
    const oneTimeAddons = input.oneTimeAddons
        .filter((addon) => addon.endsAt.getTime() > nowMs)
        .map((addon) => ({
            name: addon.name,
            remainingDays: Math.ceil((addon.endsAt.getTime() - nowMs) / DAY_MS)
        }));
    return {
        vertical: input.vertical,
        paymentMethod: input.paymentMethod,
        touristVipLost: input.versionInheritsTouristVip && !input.anotherTitleInheritsTouristVip,
        oneTimeAddons,
        promoLost: promoLostFor({
            paymentMethod: input.paymentMethod,
            hasLivePromo: input.hasLivePromo
        })
    };
}

function promoLostFor(input: {
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly hasLivePromo: boolean;
}): boolean {
    switch (input.paymentMethod) {
        case 'CARD':
            return input.hasLivePromo;
        case 'MANUAL':
            return false;
        default: {
            const unreachable: never = input.paymentMethod;
            return unreachable;
        }
    }
}

const paymentMethodSchema = z.enum(['CARD', 'MANUAL']);

async function versionInheritsTouristVip(planVersionId: string | null): Promise<boolean> {
    if (!planVersionId) return false;
    const version = await planCatalogModel.findPlanVersion({ id: planVersionId });
    return version?.inheritsTouristVip === true;
}

/** Whether a title of the user outside `excludedIds` still inherits Tourist VIP. */
async function anotherTitleInherits(input: {
    readonly userId: string;
    readonly excludedIds: readonly string[];
}): Promise<boolean> {
    const titles = await touristVipModel.findTitleRows({ userId: input.userId });
    for (const title of titles) {
        if (input.excludedIds.includes(title.id)) continue;
        if (await versionInheritsTouristVip(title.planVersionId)) return true;
    }
    return false;
}

/** The user's live one-time addons that apply to a vertical, soonest to end first. */
async function findLiveOneTimeAddons(input: {
    readonly userId: string;
    readonly vertical: string;
    readonly now: Date;
    /** Leaves out the addons of `USER` scope, which no agreement line carries (D20). */
    readonly excludeUserScope?: boolean;
}): Promise<readonly { readonly name: string; readonly endsAt: Date }[]> {
    const rows = await getDb()
        .select({ name: addons.name, endsAt: addonInstances.endsAt })
        .from(addonInstances)
        .innerJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
        .innerJoin(addons, eq(addons.id, addonProducts.addonId))
        .innerJoin(addonVersions, eq(addonVersions.id, addonInstances.addonVersionId))
        .where(
            and(
                eq(addonInstances.ownerId, input.userId),
                eq(addonInstances.status, 'ACTIVE'),
                eq(addonProducts.chargeKind, 'UNA_VEZ'),
                gt(addonInstances.endsAt, input.now),
                sql`${input.vertical} = ANY(${addonProducts.compatibleVerticals})`,
                input.excludeUserScope ? ne(addonVersions.scopeType, 'USER') : undefined
            )
        )
        .orderBy(asc(addonInstances.endsAt), asc(addons.name));
    return rows.flatMap((row) => (row.endsAt ? [{ name: row.name, endsAt: row.endsAt }] : []));
}

/** What the suspension notice of an agreement says: one line per child (AC-16.3, AC-16.5). */
export interface AgreementSuspensionNoticeContent {
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly locale: 'es' | 'en' | 'pt';
    readonly accountUnclaimed: boolean;
    readonly agreement: {
        readonly tradeName: string;
        readonly lines: readonly {
            readonly vertical: string;
            readonly planName: string;
            readonly touristVipLost: boolean;
            readonly oneTimeAddons: ArrearsSuspensionNoticeContent['oneTimeAddons'];
        }[];
    };
}

/**
 * Reads what the suspension notice of an agreement payer says (HOS-3562). The payer has no
 * vertical, so each child answers for its own: its benefits and its one-time addons. Tourist VIP
 * is lost by a line only when no title outside this agreement still gives it, because every line
 * is suspended together. It decides nothing about the suspension.
 *
 * @param input.subscription - The `ACUERDO` payer, still in its origin status
 * @param input.now - The instant the remaining addon days are counted from
 * @returns The content, or `undefined` when the account has nobody to write to
 */
export async function readAgreementSuspensionNoticeContent(input: {
    readonly subscription: SelectSubscription;
    readonly now: Date;
}): Promise<AgreementSuspensionNoticeContent | undefined> {
    const { subscription: payer, now } = input;
    if (payer.class !== 'ACUERDO' || !payer.userId)
        throw new Error('The suspended subscription is not an agreement payer');
    const userId = payer.userId;
    const paymentMethod = paymentMethodSchema.parse(payer.paymentMethod);
    const db = getDb();
    const notice = await readAgreementNoticeSubject({ tx: db, payerSubscriptionId: payer.id });
    if (!notice) return undefined;
    const children = await db
        .select({
            id: subscriptions.id,
            vertical: subscriptions.vertical,
            planVersionId: subscriptions.planVersionId
        })
        .from(subscriptions)
        .where(eq(subscriptions.payerSubscriptionId, payer.id));
    const anotherInherits = await anotherTitleInherits({
        userId,
        excludedIds: children.map((child) => child.id)
    });
    const { tradeName, lines } = notice.subject.agreement;
    return {
        paymentMethod,
        locale: notice.locale,
        accountUnclaimed: notice.subject.accountUnclaimed,
        agreement: {
            tradeName,
            lines: await Promise.all(
                lines.map(async ({ vertical, planName }) => {
                    const child = children.find((row) => row.vertical === vertical);
                    const { touristVipLost, oneTimeAddons } = buildArrearsSuspensionNoticeContent({
                        vertical,
                        paymentMethod,
                        versionInheritsTouristVip: await versionInheritsTouristVip(
                            child?.planVersionId ?? null
                        ),
                        anotherTitleInheritsTouristVip: anotherInherits,
                        oneTimeAddons: await findLiveOneTimeAddons({
                            userId,
                            vertical,
                            now,
                            excludeUserScope: true
                        }),
                        hasLivePromo: false,
                        now
                    });
                    return { vertical, planName, touristVipLost, oneTimeAddons };
                })
            )
        }
    };
}

/**
 * Reads the facts of the arrears suspension notice for one row and builds its
 * content. Everything read belongs to the row's user and to this subscription.
 * The read decides nothing about S6: it is only what the notice says. If it
 * throws, the caller sends no half notice.
 *
 * @param input.subscription - The row being suspended (still in its origin status)
 * @param input.now - The instant the remaining addon days are counted from
 * @returns The notice content
 */
export async function readArrearsSuspensionNoticeContent(input: {
    readonly subscription: SelectSubscription;
    readonly now: Date;
}): Promise<ArrearsSuspensionNoticeContent> {
    const { subscription, now } = input;
    if (!subscription.userId || !subscription.vertical)
        throw new Error('The suspended subscription has no user or vertical');
    const userId = subscription.userId;
    const vertical = subscription.vertical;
    const paymentMethod = paymentMethodSchema.parse(subscription.paymentMethod);

    const inherits = await versionInheritsTouristVip(subscription.planVersionId);
    const anotherTitleInheritsTouristVip =
        inherits && (await anotherTitleInherits({ userId, excludedIds: [subscription.id] }));
    const oneTimeAddons = await findLiveOneTimeAddons({ userId, vertical, now });

    const [promo] = await getDb()
        .select({ id: promoRedemptions.id })
        .from(promoRedemptions)
        .where(
            and(
                eq(promoRedemptions.subscriptionId, subscription.id),
                or(
                    isNull(promoRedemptions.remainingCharges),
                    gt(promoRedemptions.remainingCharges, 0)
                )
            )
        )
        .limit(1);

    return buildArrearsSuspensionNoticeContent({
        vertical,
        paymentMethod,
        versionInheritsTouristVip: inherits,
        anotherTitleInheritsTouristVip,
        oneTimeAddons,
        hasLivePromo: promo !== undefined,
        now
    });
}

/**
 * The suspension notice content of one row, whatever it is: one line per child for an agreement
 * payer, which has no vertical of its own, and the single vertical for any other subscription.
 *
 * @param input.subscription - The row being suspended (still in its origin status)
 * @param input.now - The instant the remaining addon days are counted from
 * @returns The content, or `undefined` for an agreement with nobody to write to
 */
export async function readSuspensionNoticeContent(input: {
    readonly subscription: SelectSubscription;
    readonly now: Date;
}): Promise<ArrearsSuspensionNoticeContent | AgreementSuspensionNoticeContent | undefined> {
    return input.subscription.class === 'ACUERDO'
        ? readAgreementSuspensionNoticeContent(input)
        : readArrearsSuspensionNoticeContent(input);
}
