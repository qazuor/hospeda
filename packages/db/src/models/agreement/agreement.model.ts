import { and, asc, countDistinct, eq, inArray } from 'drizzle-orm';
import { addons, addonVersions } from '../../schemas/vertical/addon-catalog.dbschema.ts';
import {
    type AGREEMENT_STATUSES,
    type AGREEMENT_VERSION_STATUSES,
    type AgreementEndReason,
    agreements,
    agreementVersionItems,
    agreementVersionLines,
    agreementVersions
} from '../../schemas/vertical/agreement.dbschema.ts';
import {
    plans,
    planVersions,
    privatePlanComplements
} from '../../schemas/vertical/plan-catalog.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

type AgreementStatus = (typeof AGREEMENT_STATUSES)[number];
type VersionStatus = (typeof AGREEMENT_VERSION_STATUSES)[number];
type AgreementInput = { readonly agreementId: string; readonly tx: DrizzleClient };
/** What an offer writes: the agreement and the immutable terms of its first version. */
type InsertOfferInput = {
    readonly tx: DrizzleClient;
    readonly customerUserId: string;
    readonly tradeName: string;
    readonly internalNotes: string | null;
    readonly createdBy: string;
    readonly now: Date;
    readonly terms: {
        readonly paymentMethod: 'CARD' | 'MANUAL';
        readonly cycle: 'monthly' | 'annual';
        readonly amountMinor: number;
        /** `null` for MANUAL only; the DB refuses any other combination. */
        readonly graceDays: number | null;
        readonly lines: readonly { readonly vertical: string; readonly planVersionId: string }[];
        /** Free items, in display order. */
        readonly items: readonly string[];
    };
};
type VersionInput = { readonly versionId: string; readonly tx: DrizzleClient };

/** Transaction-scoped reads and guarded writes for commercial agreements. */
export class AgreementModel {
    /** Discover the aggregate before taking its lock; this read takes no row lock. */
    async findAgreementIdForVersion({ versionId, tx }: VersionInput): Promise<string | null> {
        const [row] = await tx
            .select({ agreementId: agreementVersions.agreementId })
            .from(agreementVersions)
            .where(eq(agreementVersions.id, versionId));
        return row?.agreementId ?? null;
    }

    /** Lock the agreement before its versions and payer. */
    async lockAgreement({ agreementId, tx }: AgreementInput) {
        const [row] = await tx
            .select()
            .from(agreements)
            .where(eq(agreements.id, agreementId))
            .for('update');
        return row ?? null;
    }

    /** Lock versions in the global deterministic UUID order. */
    async lockVersions({ agreementId, tx }: AgreementInput) {
        return tx
            .select()
            .from(agreementVersions)
            .where(eq(agreementVersions.agreementId, agreementId))
            .orderBy(asc(agreementVersions.id))
            .for('update');
    }

    /** Every version of the agreement, without a lock and in no particular order. */
    async findVersions({ agreementId, tx }: AgreementInput) {
        return tx
            .select()
            .from(agreementVersions)
            .where(eq(agreementVersions.agreementId, agreementId));
    }

    /** Keep the agreement from changing until the transaction ends, without writing it. */
    async shareAgreement({ agreementId, tx }: AgreementInput): Promise<void> {
        await tx
            .select({ id: agreements.id })
            .from(agreements)
            .where(eq(agreements.id, agreementId))
            .for('share');
    }

    /** Read the versions and keep them from changing, in the order of `lockVersions`. */
    async shareVersions({ agreementId, tx }: AgreementInput) {
        return tx
            .select()
            .from(agreementVersions)
            .where(eq(agreementVersions.agreementId, agreementId))
            .orderBy(asc(agreementVersions.id))
            .for('share');
    }

    /** Read complete terms with deterministic line and benefit ordering. */
    async findVersionWithLines({ versionId, tx }: VersionInput) {
        const [row] = await tx
            .select({ agreement: agreements, version: agreementVersions })
            .from(agreementVersions)
            .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
            .where(eq(agreementVersions.id, versionId));
        if (!row) return null;
        const lines = await tx
            .select({
                vertical: agreementVersionLines.vertical,
                planVersionId: agreementVersionLines.planVersionId,
                planName: plans.name
            })
            .from(agreementVersionLines)
            .innerJoin(planVersions, eq(planVersions.id, agreementVersionLines.planVersionId))
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(eq(agreementVersionLines.agreementVersionId, versionId))
            .orderBy(asc(agreementVersionLines.vertical));
        const items = await tx
            .select()
            .from(agreementVersionItems)
            .where(eq(agreementVersionItems.agreementVersionId, versionId))
            .orderBy(asc(agreementVersionItems.position));
        return { ...row, lines, items };
    }

    /** Complements of the given private versions, named by their add-on, ordered by slug. */
    async findComplements({
        planVersionIds,
        tx
    }: {
        readonly planVersionIds: readonly string[];
        readonly tx: DrizzleClient;
    }) {
        if (planVersionIds.length === 0) return [];
        return tx
            .select({
                planVersionId: privatePlanComplements.planVersionId,
                slug: addons.slug,
                name: addons.name,
                quantity: privatePlanComplements.quantity
            })
            .from(privatePlanComplements)
            .innerJoin(addonVersions, eq(addonVersions.id, privatePlanComplements.addonVersionId))
            .innerJoin(addons, eq(addons.id, addonVersions.addonId))
            .where(inArray(privatePlanComplements.planVersionId, [...planVersionIds]))
            .orderBy(asc(addons.slug));
    }

    /**
     * Inserts an `OFFERED` agreement with its `INITIAL` version number 1, its lines and its free
     * items, positioned from 1 in the given order (AG1, AV1). The caller owns the transaction and
     * has already validated the terms.
     */
    async insertOffer({
        tx,
        customerUserId,
        tradeName,
        internalNotes,
        createdBy,
        now,
        terms
    }: InsertOfferInput): Promise<{ readonly agreementId: string; readonly versionId: string }> {
        const stamps = { createdBy, createdAt: now, updatedAt: now };
        const [agreement] = await tx
            .insert(agreements)
            .values({ customerUserId, tradeName, internalNotes, status: 'OFFERED', ...stamps })
            .returning({ id: agreements.id });
        if (!agreement) throw new Error('Agreement insert returned no row');
        const { versionId } = await this.insertVersion({
            tx,
            agreementId: agreement.id,
            versionNumber: 1,
            changeKind: 'INITIAL',
            status: 'OFFERED',
            createdBy,
            now,
            terms
        });
        return { agreementId: agreement.id, versionId };
    }

    /**
     * Inserts one version of an existing agreement with its lines and free items: an `OFFERED`
     * `INITIAL` replacement (AV1), an `APPLYING` `DECREASE` (CARD) or a `DECREASE` born `ACTIVE`
     * at `now` (MANUAL, AV9). The caller holds the agreement lock, chose the number and has
     * already validated the terms.
     */
    async insertVersion({
        tx,
        agreementId,
        versionNumber,
        changeKind,
        status,
        createdBy,
        now,
        terms
    }: Omit<InsertOfferInput, 'customerUserId' | 'tradeName' | 'internalNotes'> & {
        readonly agreementId: string;
        readonly versionNumber: number;
        readonly changeKind: 'INITIAL' | 'DECREASE';
        readonly status: 'OFFERED' | 'APPLYING' | 'ACTIVE';
    }): Promise<{ readonly versionId: string }> {
        const [version] = await tx
            .insert(agreementVersions)
            .values({
                agreementId,
                versionNumber,
                paymentMethod: terms.paymentMethod,
                amountMinor: terms.amountMinor,
                cycle: terms.cycle,
                graceDays: terms.graceDays,
                changeKind,
                status,
                activatedAt: status === 'ACTIVE' ? now : null,
                createdBy,
                createdAt: now,
                updatedAt: now
            })
            .returning({ id: agreementVersions.id });
        if (!version) throw new Error('Agreement version insert returned no row');
        await tx.insert(agreementVersionLines).values(
            terms.lines.map(({ vertical, planVersionId }) => ({
                agreementVersionId: version.id,
                vertical,
                planVersionId
            }))
        );
        if (terms.items.length > 0)
            await tx.insert(agreementVersionItems).values(
                terms.items.map((text, index) => ({
                    agreementVersionId: version.id,
                    position: index + 1,
                    text
                }))
            );
        return { versionId: version.id };
    }

    /** Compare-and-set lifecycle state; zero affected rows are the caller's decision. */
    async transitionVersion({
        versionId,
        from,
        to,
        now,
        tx
    }: VersionInput & {
        readonly from: VersionStatus;
        readonly to: VersionStatus;
        readonly now: Date;
    }): Promise<boolean> {
        const closed = ['SUPERSEDED', 'WITHDRAWN', 'FAILED', 'ENDED'].includes(to);
        const rows = await tx
            .update(agreementVersions)
            .set({
                status: to,
                updatedAt: now,
                ...(to === 'ACTIVE' ? { activatedAt: now } : {}),
                ...(closed ? { closedAt: now } : {})
            })
            .where(and(eq(agreementVersions.id, versionId), eq(agreementVersions.status, from)))
            .returning({ id: agreementVersions.id });
        return rows.length > 0;
    }

    /** End reason and timestamp are written together; the DB rejects a missing terminal reason. */
    async transitionAgreement({
        agreementId,
        from,
        to,
        endReason,
        now,
        tx
    }: AgreementInput & {
        readonly from: AgreementStatus;
        readonly to: AgreementStatus;
        readonly endReason?: AgreementEndReason;
        readonly now: Date;
    }): Promise<boolean> {
        const terminal = to === 'ENDED' || to === 'WITHDRAWN';
        const rows = await tx
            .update(agreements)
            .set({
                status: to,
                updatedAt: now,
                endedAt: terminal ? now : null,
                endReason: terminal ? (endReason ?? null) : null
            })
            .where(and(eq(agreements.id, agreementId), eq(agreements.status, from)))
            .returning({ id: agreements.id });
        return rows.length > 0;
    }

    /** Count distinct live agreements referencing any version of each requested plan. */
    async countLiveAgreementsForPlan({
        planIds,
        tx
    }: {
        readonly planIds: readonly string[];
        readonly tx: DrizzleClient;
    }) {
        if (planIds.length === 0) return [];
        return tx
            .select({ planId: planVersions.planId, count: countDistinct(agreements.id) })
            .from(agreements)
            .innerJoin(agreementVersions, eq(agreementVersions.agreementId, agreements.id))
            .innerJoin(
                agreementVersionLines,
                eq(agreementVersionLines.agreementVersionId, agreementVersions.id)
            )
            .innerJoin(planVersions, eq(planVersions.id, agreementVersionLines.planVersionId))
            .where(
                and(
                    inArray(agreements.status, ['OFFERED', 'ACTIVE']),
                    inArray(planVersions.planId, [...planIds])
                )
            )
            .groupBy(planVersions.planId);
    }
}

/** Shared stateless agreement repository. */
export const agreementModel = new AgreementModel();
