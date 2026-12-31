import { and, asc, eq, exists, inArray, lt, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '../../client.ts';
import { addonVersions } from '../../schemas/vertical/addon-catalog.dbschema.ts';
import { addonInstances } from '../../schemas/vertical/addon-product.dbschema.ts';
import { agreements, agreementVersions } from '../../schemas/vertical/agreement.dbschema.ts';
import { planVersions } from '../../schemas/vertical/plan-catalog.dbschema.ts';
import { providerLinks } from '../../schemas/vertical/provider-link.dbschema.ts';
import {
    LIVE_SUBSCRIPTION_STATUSES,
    type SelectSubscription,
    subscriptions
} from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { TERMINAL_SUBSCRIPTION_STATUSES } from '../reconciliation-inventory/reconciliation-inventory.model.ts';

/** The addon instance states that still cover their target. */
const LIVE_ADDON_INSTANCE_STATUSES = ['PENDING_AUTHORIZATION', 'ACTIVE'] as const;

/** An agreement payer and one of its children, as the consistency sweep read them unlocked. */
export interface AgreementPayerChildRow {
    readonly payer: SelectSubscription;
    readonly child: SelectSubscription;
}

type SweepReadInput = { readonly db?: DrizzleClient };

async function readPayersWithChildren(input: {
    readonly db: DrizzleClient;
    readonly payerStatuses: readonly string[];
    readonly childStatuses?: readonly string[];
}): Promise<readonly AgreementPayerChildRow[]> {
    const child = alias(subscriptions, 'agreement_child');
    return input.db
        .select({ payer: subscriptions, child })
        .from(subscriptions)
        .innerJoin(child, eq(child.payerSubscriptionId, subscriptions.id))
        .where(
            and(
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.status, input.payerStatuses),
                input.childStatuses ? inArray(child.status, input.childStatuses) : undefined
            )
        )
        .orderBy(asc(subscriptions.id), asc(child.id));
}

/** Every live agreement payer with each of its children, whatever the child's state. */
export async function findLiveAgreementPayersWithChildren(
    input: SweepReadInput = {}
): Promise<readonly AgreementPayerChildRow[]> {
    return readPayersWithChildren({
        db: input.db ?? getDb(),
        payerStatuses: LIVE_SUBSCRIPTION_STATUSES
    });
}

/** The live children of a terminal payer: no later transition of that payer will close them. */
export async function findLiveChildrenOfTerminalAgreementPayers(
    input: SweepReadInput = {}
): Promise<readonly AgreementPayerChildRow[]> {
    return readPayersWithChildren({
        db: input.db ?? getDb(),
        payerStatuses: TERMINAL_SUBSCRIPTION_STATUSES,
        childStatuses: LIVE_SUBSCRIPTION_STATUSES
    });
}

/** A live `VERTICAL_SUBSCRIPTION` or `LISTING` add-on instance (check (b) selection). */
export interface AgreementAddonTargetRow {
    readonly addonInstanceId: string;
    readonly ownerId: string;
    readonly scopeType: 'VERTICAL_SUBSCRIPTION' | 'LISTING';
    readonly targetId: string | null;
    /** The vertical of the anchored subscription (`VERTICAL_SUBSCRIPTION`); `null` for a listing. */
    readonly targetVertical: string | null;
}

/**
 * Every live `VERTICAL_SUBSCRIPTION`/`LISTING` add-on instance owned by a customer with a live
 * agreement child, unlocked. The check (b) resolver turns each one into the child it targets: a
 * `VERTICAL_SUBSCRIPTION` instance names a subscription whose vertical is read here (so an old
 * title of the same vertical matches too), a `LISTING` instance names a listing whose vertical the
 * caller resolves. Starting from the live children — the join below drops every add-on whose owner
 * has none — is what keeps a listing of an unrelated customer from being resolved every run.
 */
export async function findLiveAgreementAddonTargets(
    input: SweepReadInput = {}
): Promise<readonly AgreementAddonTargetRow[]> {
    const child = alias(subscriptions, 'agreement_child');
    const target = alias(subscriptions, 'addon_target');
    const db = input.db ?? getDb();
    const rows = await db
        .select({
            addonInstanceId: addonInstances.id,
            ownerId: addonInstances.ownerId,
            scopeType: addonVersions.scopeType,
            targetId: addonInstances.targetId,
            targetVertical: target.vertical
        })
        .from(addonInstances)
        .innerJoin(addonVersions, eq(addonVersions.id, addonInstances.addonVersionId))
        .leftJoin(target, eq(target.id, addonInstances.targetId))
        .where(
            and(
                inArray(addonVersions.scopeType, ['VERTICAL_SUBSCRIPTION', 'LISTING']),
                inArray(addonInstances.status, LIVE_ADDON_INSTANCE_STATUSES),
                exists(
                    db
                        .select({ id: child.id })
                        .from(child)
                        .where(
                            and(
                                eq(child.userId, addonInstances.ownerId),
                                eq(child.paymentMethod, 'AGREEMENT'),
                                inArray(child.status, LIVE_SUBSCRIPTION_STATUSES)
                            )
                        )
                )
            )
        );
    return rows.map((row) => ({
        addonInstanceId: row.addonInstanceId,
        ownerId: row.ownerId,
        scopeType: row.scopeType as 'VERTICAL_SUBSCRIPTION' | 'LISTING',
        targetId: row.targetId,
        targetVertical: row.targetVertical
    }));
}

/** A live agreement child, for the add-on and Tourist VIP checks. */
export interface AgreementLiveChildRow {
    readonly childId: string;
    readonly userId: string;
    readonly vertical: string;
}

/** Every live agreement child, unlocked: `PRINCIPAL` rows paid by a payer. */
export async function findLiveAgreementChildren(
    input: SweepReadInput = {}
): Promise<readonly AgreementLiveChildRow[]> {
    const rows = await (input.db ?? getDb())
        .select({
            childId: subscriptions.id,
            userId: subscriptions.userId,
            vertical: subscriptions.vertical
        })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.paymentMethod, 'AGREEMENT'),
                inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)
            )
        );
    return rows.flatMap((row) =>
        row.userId && row.vertical
            ? [{ childId: row.childId, userId: row.userId, vertical: row.vertical }]
            : []
    );
}

/** A live non-agreement `PRINCIPAL` whose plan version inherits Tourist VIP (check (e) selection). */
export interface DuplicatedTouristVipRow {
    readonly principalId: string;
    readonly userId: string;
}

/**
 * Every customer with a live agreement child in vertical `tourist` AND a live non-agreement
 * `PRINCIPAL` whose plan version `inherits_tourist_vip`. The D26 refusal and the D18 authorize
 * check share no lock, so both can commit; check (e) opens MOT:29 on the `PRINCIPAL`.
 */
export async function findDuplicatedTouristVipPrincipals(
    input: SweepReadInput = {}
): Promise<readonly DuplicatedTouristVipRow[]> {
    const child = alias(subscriptions, 'agreement_child');
    const db = input.db ?? getDb();
    const rows = await db
        .select({
            principalId: subscriptions.id,
            userId: subscriptions.userId
        })
        .from(subscriptions)
        .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
        .where(
            and(
                eq(subscriptions.class, 'PRINCIPAL'),
                ne(subscriptions.paymentMethod, 'AGREEMENT'),
                inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES),
                eq(planVersions.inheritsTouristVip, true),
                exists(
                    db
                        .select({ id: child.id })
                        .from(child)
                        .where(
                            and(
                                eq(child.userId, subscriptions.userId),
                                eq(child.paymentMethod, 'AGREEMENT'),
                                eq(child.vertical, 'tourist'),
                                inArray(child.status, LIVE_SUBSCRIPTION_STATUSES)
                            )
                        )
                )
            )
        );
    return rows.flatMap((row) =>
        row.userId ? [{ principalId: row.principalId, userId: row.userId }] : []
    );
}

/** A price decrease still `APPLYING` and the payer it belongs to (check (c) selection). */
export interface StaleApplyingAgreementVersionRow {
    readonly agreementId: string;
    readonly versionId: string;
    readonly amountMinor: number;
    readonly payerId: string;
    /** The payer's preapproval; `null` when it has none. */
    readonly authorizationId: string | null;
}

/**
 * The `APPLYING` versions of `ACTIVE` agreements created before `before`, oldest first, with the
 * live payer of the version in force, unlocked.
 */
export async function findStaleApplyingAgreementVersions(input: {
    readonly before: Date;
    readonly db?: DrizzleClient;
}): Promise<readonly StaleApplyingAgreementVersionRow[]> {
    const active = alias(agreementVersions, 'active_version');
    return (input.db ?? getDb())
        .select({
            agreementId: agreementVersions.agreementId,
            versionId: agreementVersions.id,
            amountMinor: agreementVersions.amountMinor,
            payerId: subscriptions.id,
            authorizationId: providerLinks.providerId
        })
        .from(agreementVersions)
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .innerJoin(active, and(eq(active.agreementId, agreements.id), eq(active.status, 'ACTIVE')))
        .innerJoin(
            subscriptions,
            and(
                eq(subscriptions.agreementVersionId, active.id),
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)
            )
        )
        .leftJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .where(
            and(
                eq(agreementVersions.status, 'APPLYING'),
                eq(agreements.status, 'ACTIVE'),
                lt(agreementVersions.createdAt, input.before)
            )
        )
        .orderBy(asc(agreementVersions.createdAt), asc(agreementVersions.id));
}
