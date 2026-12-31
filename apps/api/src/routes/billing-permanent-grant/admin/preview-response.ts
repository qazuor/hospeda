import {
    type EntityRef,
    type PermanentGrantPreviewResponse,
    type PermanentGrantRevocationPreviewResponse,
    VerticalEnumSchema
} from '@repo/schemas';
import {
    type PermanentGrantPreviewEffects,
    type previewPermanentGrantRevocation,
    resolveEntityRefs
} from '@repo/service-core';

/**
 * Names the person, the plans and the subscriptions an act is about, with one query per type
 * whatever the number of rows (HOS-4576). It rejects when the names cannot be read, so the panel
 * offers a retry instead of a confirmation without names.
 *
 * Call it once the service has checked the permission and the subject.
 */
export async function describePermanentGrantAct(input: {
    readonly beneficiaryUserId: string;
    readonly planIds: readonly string[];
    readonly subscriptionIds?: readonly string[];
}): Promise<{
    readonly beneficiary: EntityRef;
    readonly planFor: (planId: string) => EntityRef;
    readonly subscriptionFor: (subscriptionId: string) => EntityRef;
}> {
    const beneficiary = { type: 'user' as const, id: input.beneficiaryUserId };
    const { refFor } = await resolveEntityRefs({
        refs: [
            beneficiary,
            ...input.planIds.map((id) => ({ type: 'plan' as const, id })),
            ...(input.subscriptionIds ?? []).map((id) => ({ type: 'subscription' as const, id }))
        ]
    });
    return {
        beneficiary: refFor(beneficiary),
        planFor: (id) => refFor({ type: 'plan', id }),
        subscriptionFor: (id) => refFor({ type: 'subscription', id })
    };
}

/** The answer of the grant and anchor previews: the projected effects and who they are about. */
export async function buildPermanentGrantPreviewResponse(input: {
    readonly effects: PermanentGrantPreviewEffects;
    readonly beneficiaryUserId: string;
    readonly planIds: readonly string[];
}): Promise<PermanentGrantPreviewResponse> {
    const { effects, planIds } = input;
    // Read after the projection was rolled back, so a status is today's and not the projected one.
    const names = await describePermanentGrantAct({
        beneficiaryUserId: input.beneficiaryUserId,
        planIds,
        subscriptionIds: effects.stoppedCharges.map(({ subscriptionId }) => subscriptionId)
    });
    return {
        beneficiary: names.beneficiary,
        plans: planIds.map(names.planFor),
        stoppedCharges: effects.stoppedCharges.map((row) => ({
            ...row,
            vertical: VerticalEnumSchema.parse(row.vertical),
            subscription: names.subscriptionFor(row.subscriptionId)
        })),
        endingCourtesies: effects.endingCourtesies.map((row) => ({
            ...row,
            vertical: VerticalEnumSchema.parse(row.vertical),
            endsAt: row.endsAt.toISOString()
        })),
        closedDeferredBalances: effects.closedDeferredBalances.map((row) => ({
            ...row,
            vertical: VerticalEnumSchema.parse(row.vertical)
        })),
        convertedAddons: effects.convertedAddons.map((row) => ({ ...row }))
    };
}

/** The answer of the revocation preview: what is lost, by whom, and which charges stop. */
export async function buildPermanentGrantRevocationPreviewResponse(
    result: Awaited<ReturnType<typeof previewPermanentGrantRevocation>>
): Promise<PermanentGrantRevocationPreviewResponse> {
    const { planIds, stoppedSubscriptionIds, beneficiaryUserId } = result;
    const names = await describePermanentGrantAct({
        beneficiaryUserId,
        planIds,
        subscriptionIds: stoppedSubscriptionIds
    });
    return {
        beneficiary: names.beneficiary,
        plans: planIds.map(names.planFor),
        permanentGrantId: result.permanentGrantId,
        verticalsLosingService: result.verticalsLosingService.map((vertical) =>
            VerticalEnumSchema.parse(vertical)
        ),
        addonsTurnedOff: result.addonsTurnedOff.map((row) => ({ ...row })),
        stoppedCharges: stoppedSubscriptionIds.map((subscriptionId) => ({
            subscriptionId,
            subscription: names.subscriptionFor(subscriptionId)
        })),
        trialReturns: result.trialReturns,
        oldDebitResumes: result.oldDebitResumes
    };
}
