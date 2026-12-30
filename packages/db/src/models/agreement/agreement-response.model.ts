import { and, asc, eq } from 'drizzle-orm';
import {
    agreementAdjustmentRequests,
    agreementResponseStates,
    agreementWelcomeSeen
} from '../../schemas/vertical/agreement-response.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Explicit transaction-bound response reads and initialization; reads never initialize state. */
export class AgreementResponseModel {
    /** Read only this version's response, without falling back to an earlier version. */
    async find({ versionId, tx }: { readonly versionId: string; readonly tx: DrizzleClient }) {
        const [row] = await tx
            .select()
            .from(agreementResponseStates)
            .where(eq(agreementResponseStates.agreementVersionId, versionId));
        return row ?? null;
    }

    /** Initialize a new INITIAL version inside the caller's offer transaction. */
    async insert({
        state,
        tx
    }: {
        readonly state: typeof agreementResponseStates.$inferInsert;
        readonly tx: DrizzleClient;
    }) {
        const [row] = await tx.insert(agreementResponseStates).values(state).returning();
        return row;
    }
}

/** Durable idempotency for adjustment submissions; callers map CONFLICT to the typed 409. */
export class AgreementAdjustmentRequestModel {
    /** Preserve the original text when an idempotency key is replayed. */
    async insert({
        request,
        tx
    }: {
        readonly request: typeof agreementAdjustmentRequests.$inferInsert;
        readonly tx: DrizzleClient;
    }) {
        const [inserted] = await tx
            .insert(agreementAdjustmentRequests)
            .values(request)
            .onConflictDoNothing()
            .returning();
        if (inserted) return { outcome: 'CREATED' as const, request: inserted };
        const [existing] = await tx
            .select()
            .from(agreementAdjustmentRequests)
            .where(
                and(
                    eq(agreementAdjustmentRequests.versionId, request.versionId),
                    eq(agreementAdjustmentRequests.customerUserId, request.customerUserId),
                    eq(agreementAdjustmentRequests.requestId, request.requestId)
                )
            );
        if (!existing) throw new Error('Adjustment identity not found after conflict');
        return {
            outcome:
                existing.message === request.message ? ('REPLAY' as const) : ('CONFLICT' as const),
            request: existing
        };
    }

    /** Stable version-local history. */
    async list({ versionId, tx }: { readonly versionId: string; readonly tx: DrizzleClient }) {
        return tx
            .select()
            .from(agreementAdjustmentRequests)
            .where(eq(agreementAdjustmentRequests.versionId, versionId))
            .orderBy(
                asc(agreementAdjustmentRequests.createdAt),
                asc(agreementAdjustmentRequests.id)
            );
    }
}

/** Agreement-scoped welcome acknowledgement, independent of replacement versions. */
export class AgreementWelcomeSeenModel {
    /** Keep the first explicit acknowledgement unchanged on retries. */
    async acknowledge({
        acknowledgement,
        tx
    }: {
        readonly acknowledgement: typeof agreementWelcomeSeen.$inferInsert;
        readonly tx: DrizzleClient;
    }): Promise<void> {
        await tx.insert(agreementWelcomeSeen).values(acknowledgement).onConflictDoNothing();
    }

    /** Read acknowledgement without marking it seen. */
    async find({ agreementId, tx }: { readonly agreementId: string; readonly tx: DrizzleClient }) {
        const [row] = await tx
            .select()
            .from(agreementWelcomeSeen)
            .where(eq(agreementWelcomeSeen.agreementId, agreementId));
        return row ?? null;
    }
}
