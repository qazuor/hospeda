import type { BillingForVerticals } from '@repo/billing-verticals-contract';
import { LISTING_SECTIONS, PublicationStatusEnum, VerticalEnumSchema } from '@repo/schemas';
import { resolveListingSectionPresence } from '../listing-sections/resolve-listing-sections';
import { resolveAdministrativeActionStep } from './administrative-action-step';
import {
    ADMINISTRATIVE_ACTION_LISTING_OPERATIONS,
    type ListingAdministrativeAction
} from './administrative-actions';
import { type EffectiveSetPort, resolveEntitlementStep } from './entitlement-step';
import { type ListingLimitDeltaPort, resolveLimitStep } from './limit-step';
import {
    type ListingOperation,
    type ListingVertical,
    OPERATION_PASSES_STEP5,
    OPERATION_STEP6_KEY
} from './listing-operation';
import { isPreTrialDraftLimitKey, type PreTrialDraftLimitsPort } from './pre-trial-draft-limit';
import { type ListingAccessFacts, resolveResourceStep } from './resource-step';
import { resolveResourceVertical } from './resource-vertical';

/** The listing authorization decision and its subject when access is granted. */
export type ListingAccessResult =
    | {
          readonly allowed: true;
          readonly subjectId: string | null;
          readonly evaluatedSteps: readonly (3 | 4 | '4b' | 5 | 6 | 7)[];
      }
    | {
          readonly allowed: false;
          readonly reason:
              | 'NOT_FOUND'
              | 'FORBIDDEN'
              | 'NO_COVERAGE'
              | 'NO_CAPABILITY'
              | 'LIMIT_REACHED'
              | 'UNAUTHENTICATED';
          readonly key?: string;
          readonly max?: number;
          readonly requested?: number;
      }
    | {
          readonly allowed: false;
          readonly reason: 'SECTION_ABSENT';
          readonly section: string;
      };

/**
 * Resolve the vertical precondition, then steps 3, 4, 5, 6 and 7 in order
 * (V5.md §1.2). Step 1 rejects a guest (`actorId` null or empty) on every
 * operation except READ_PUBLIC. Callers must pass null for a guest; the API's
 * guest actor has a UUID and must be identified with `isGuestActor(actor)`.
 * The vertical precondition runs first, so a mismatched declared vertical
 * returns NOT_FOUND even for a guest.
 *
 * `adminAction` — step 3: the administrative action the route runs (15 or 23),
 * whether the actor holds its permission, and whether the actor is a system
 * actor. Each action admits only its own operations
 * (`ADMINISTRATIVE_ACTION_LISTING_OPERATIONS`); once permitted, the subject is
 * the listing owner and steps 4 to 7 run on them.
 *
 * `createSubjectId` — step 3 on `CREATE` (ACC:15, H12): there is no listing yet,
 * so the owner on whose behalf the listing is created comes from the request.
 * Without it an administrative `CREATE` is FORBIDDEN; when it names the actor,
 * step 3 refuses `actor = subject`; otherwise steps 5 to 7 run on that owner.
 *
 * `requiredKeys` — additional catalog capability keys that the route demands
 * beyond the operation key. Evaluated in step 6 on the subject after the
 * operation key and before the limit step (step 7). All keys are mandatory
 * (AND logic); the first failure returns `NO_CAPABILITY` with that key.
 *
 * `preTrialDraftLimits` — step 7 on a DRAFT (HOS-1721, DEC-TRIAL-007): for a
 * photo limit the subject's effective set does not carry, the cap is what the
 * trial will grant at first publish, so a pre-trial owner can reach that
 * publish. Only DRAFT listings and {@link isPreTrialDraftLimitKey} keys ask it;
 * every other limit keeps reading an absent value as `0`.
 *
 * `listingId` + `listingLimitDelta` — step 7 on one listing (HOS-2669): the grants of the
 * listing's own `LISTING`-scope add-ons are folded onto the cached value (see `resolveLimitStep`).
 */
export async function resolveListingAccess(args: {
    readonly actorId: string | null;
    readonly vertical: string;
    readonly declaredVertical?: string | null;
    readonly facts: ListingAccessFacts | null;
    readonly operation: ListingOperation;
    readonly adminAction?: {
        readonly action: ListingAdministrativeAction;
        readonly permitted: boolean;
        readonly isSystemActor: boolean;
    };
    readonly createSubjectId?: string | null;
    readonly step6Key?: string;
    readonly requiredKeys?: readonly string[];
    readonly sections?: {
        readonly requested: readonly {
            readonly id: string;
            readonly intent: 'read' | 'write' | 'delete';
            readonly traits?: readonly string[];
        }[];
        /**
         * The listing's business lines after this request, unvalidated: they come from
         * the stored row or the request body, and step 4b throws on a value that is not
         * a business line of the vertical.
         */
        readonly resultingBusinessLines: readonly string[];
    };
    readonly limit?: { readonly key: string; readonly requested: number };
    readonly billing: Pick<BillingForVerticals, 'coverage'>;
    readonly effectiveSet: EffectiveSetPort;
    readonly preTrialDraftLimits?: PreTrialDraftLimitsPort;
    readonly listingId?: string;
    readonly listingLimitDelta?: ListingLimitDeltaPort;
}): Promise<ListingAccessResult> {
    const vertical = resolveResourceVertical({
        resourceVertical: args.vertical,
        declaredVertical: args.declaredVertical
    });
    if (!vertical.allowed) return vertical;
    // Step 1 — "quién es": guest fails except for READ_PUBLIC.
    if (!args.actorId && args.operation !== 'READ_PUBLIC')
        return { allowed: false, reason: 'UNAUTHENTICATED' };
    const evaluatedSteps: (3 | 4 | '4b' | 5 | 6 | 7)[] = [];
    let subjectId = args.actorId;
    if (args.adminAction) {
        evaluatedSteps.push(3);
        if (args.actorId === null) return { allowed: false, reason: 'FORBIDDEN' };
        const actionSubjectId =
            args.operation === 'CREATE'
                ? (args.createSubjectId ?? null)
                : (args.facts?.ownerId ?? null);
        if (args.operation === 'CREATE' && !actionSubjectId)
            return { allowed: false, reason: 'FORBIDDEN' };
        const action = resolveAdministrativeActionStep({
            action: args.adminAction.action,
            actorId: args.actorId,
            subjectId: actionSubjectId,
            permitted: args.adminAction.permitted,
            isSystemActor: args.adminAction.isSystemActor
        });
        if (!action.allowed) return action;
        if (
            !ADMINISTRATIVE_ACTION_LISTING_OPERATIONS[args.adminAction.action].includes(
                args.operation
            )
        )
            return { allowed: false, reason: 'FORBIDDEN' };
        subjectId = actionSubjectId;
    }
    if (args.operation === 'CREATE') {
        if (args.facts !== null) throw new Error('CREATE must not have listing facts');
    } else {
        evaluatedSteps.push(4);
        const resource = resolveResourceStep({
            actorId: subjectId,
            facts: args.facts,
            operation: args.operation
        });
        if (!resource.allowed) return resource;
    }
    if (subjectId === null && args.operation !== 'READ_PUBLIC') {
        return { allowed: false, reason: 'NOT_FOUND' };
    }
    if (args.sections) {
        evaluatedSteps.push('4b');
        const presence = resolveListingSectionPresence({
            vertical: args.vertical as ListingVertical,
            businessLines: args.sections.resultingBusinessLines,
            requested: args.sections.requested.map(({ id }) => id)
        });
        for (const requested of args.sections.requested) {
            if (!presence.get(requested.id)) continue;
            const isOwnerSubject =
                (subjectId !== null && subjectId === args.facts?.ownerId) ||
                (args.operation === 'CREATE' && subjectId === args.actorId) ||
                Boolean(args.adminAction?.permitted);
            if (requested.intent === 'read' && isOwnerSubject) continue;
            if (requested.intent === 'delete' && args.actorId === subjectId) continue;
            if (isOwnerSubject)
                return { allowed: false, reason: 'SECTION_ABSENT', section: requested.id };
            return { allowed: false, reason: 'NOT_FOUND' };
        }
    }
    if (OPERATION_PASSES_STEP5[args.operation]) {
        evaluatedSteps.push(5);
        if (subjectId === null) return { allowed: false, reason: 'NOT_FOUND' };
        const coverage = await args.billing.coverage({
            userId: subjectId,
            vertical: VerticalEnumSchema.parse(args.vertical)
        });
        if (coverage.sources.length === 0) return { allowed: false, reason: 'NO_COVERAGE' };
    }
    const requirement = OPERATION_STEP6_KEY[args.operation];
    let keys: readonly string[] = [];
    let sectionRequiredKeys: readonly string[] = [];
    if (requirement.kind === 'KEY') keys = [requirement.key];
    if (requirement.kind === 'CALLER_KEY') {
        if (!args.step6Key) throw new Error('READ_OWN_COMMERCIAL requires step6Key');
        keys = [args.step6Key];
    }
    if (requirement.kind === 'VERTICAL_KEY' || requirement.kind === 'ANY_OF_VERTICAL') {
        if (
            requirement.kind !== 'VERTICAL_KEY' ||
            !args.facts?.publicationStatus ||
            !requirement.exceptInStates.includes(args.facts.publicationStatus)
        ) {
            const key = requirement.keys[args.vertical as ListingVertical];
            if (!key) return { allowed: false, reason: 'NO_CAPABILITY' };
            keys = typeof key === 'string' ? [key] : key;
        }
    }
    if (args.sections) {
        const catalogSections: readonly {
            readonly id: string;
            readonly entitlementKey?: string;
            readonly traits?: readonly { readonly id: string; readonly entitlementKey?: string }[];
        }[] = LISTING_SECTIONS[args.vertical as ListingVertical];
        const sectionKeys = args.sections.requested.flatMap(({ id, intent, traits = [] }) => {
            const section = catalogSections.find((entry) => entry.id === id);
            return [
                ...(intent === 'write' ? [section?.entitlementKey] : []),
                ...(intent === 'delete'
                    ? []
                    : traits.map(
                          (trait) =>
                              section?.traits?.find((item) => item.id === trait)?.entitlementKey
                      ))
            ].filter((key): key is string => Boolean(key));
        });
        sectionRequiredKeys = sectionKeys;
    }
    if (keys.length > 0) {
        evaluatedSteps.push(6);
        if (subjectId === null) return { allowed: false, reason: 'NOT_FOUND' };
        const entitlement = await resolveEntitlementStep({
            userId: subjectId,
            vertical: VerticalEnumSchema.parse(args.vertical),
            keys,
            effectiveSet: args.effectiveSet
        });
        if (!entitlement.allowed) return entitlement;
    }
    const requiredKeys = [...(args.requiredKeys ?? []), ...sectionRequiredKeys];
    if (args.requiredKeys || sectionRequiredKeys.length > 0) {
        if (!evaluatedSteps.includes(6)) evaluatedSteps.push(6);
        if (subjectId === null) return { allowed: false, reason: 'NOT_FOUND' };
        for (const key of requiredKeys) {
            const entitlement = await resolveEntitlementStep({
                userId: subjectId,
                vertical: VerticalEnumSchema.parse(args.vertical),
                keys: [key],
                effectiveSet: args.effectiveSet
            });
            if (!entitlement.allowed) return entitlement;
        }
    }
    if (args.limit) {
        evaluatedSteps.push(7);
        if (subjectId === null) return { allowed: false, reason: 'NOT_FOUND' };
        const limitSubjectId = subjectId;
        const limitVertical = VerticalEnumSchema.parse(args.vertical);
        const limitKey = args.limit.key;
        const draftLimits = args.preTrialDraftLimits;
        const fallbackMax =
            draftLimits &&
            args.facts?.publicationStatus === PublicationStatusEnum.DRAFT &&
            isPreTrialDraftLimitKey({ vertical: limitVertical, key: limitKey })
                ? async () =>
                      (await draftLimits({ userId: limitSubjectId, vertical: limitVertical })).get(
                          limitKey
                      )
                : undefined;
        const limit = await resolveLimitStep({
            userId: subjectId,
            vertical: limitVertical,
            limit: args.limit,
            effectiveSet: args.effectiveSet,
            fallbackMax,
            listingId: args.listingId,
            listingLimitDelta: args.listingLimitDelta
        });
        if (!limit.allowed) return limit;
    }
    return { allowed: true, subjectId, evaluatedSteps };
}
