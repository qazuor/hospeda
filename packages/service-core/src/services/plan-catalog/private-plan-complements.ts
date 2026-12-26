/**
 * Which add-on versions a private plan may fold in (HOS-2211, "Which add-ons
 * can be chosen"). Reads the add-on catalog inside the writer's transaction and
 * never writes it.
 */
import {
    addonProducts,
    addons,
    addonVersionEntitlements,
    addonVersionLimits,
    addonVersions,
    type DrizzleClient,
    FEATURED_EVENT_ENTITLEMENT_KEY,
    inArray
} from '@repo/db';
import {
    getEntitlementKeyCapability,
    getLimitKeyCapability,
    ServiceErrorCode,
    type Vertical
} from '@repo/schemas';
import { maxComplementQuantity, type PrivatePlanComplementInput } from '@repo/verticals';
import { ServiceError } from '../../types';
import { complementRefusal } from './private-plan.errors.js';

/** An add-on version with everything the complement rules read. */
export interface ComplementCandidate {
    readonly addonVersionId: string;
    readonly addonId: string;
    readonly slug: string;
    readonly name: string;
    readonly scopeType: string;
    readonly products: readonly {
        readonly versionId: string;
        readonly compatibleVerticals: readonly string[];
        readonly retiredAt: Date | null;
    }[];
    readonly entitlements: readonly string[];
    readonly limits: readonly { readonly key: string; readonly value: number }[];
}

/** Stored catalog rows that contradict their foreign keys. */
function missingAddon(message: string): ServiceError {
    return new ServiceError(ServiceErrorCode.INTERNAL_ERROR, message);
}

/**
 * The add-on of a STORED complement.
 *
 * @throws ServiceError `INTERNAL_ERROR` when the add-on version is missing
 */
export function requireComplementCandidate({
    candidates,
    addonVersionId
}: {
    readonly candidates: ReadonlyMap<string, ComplementCandidate>;
    readonly addonVersionId: string;
}): ComplementCandidate {
    const candidate = candidates.get(addonVersionId);
    if (!candidate) {
        throw missingAddon(`Private plan complement: add-on version ${addonVersionId} is missing`);
    }
    return candidate;
}

/**
 * Loads the given add-on versions, one query per table.
 *
 * @throws ServiceError `INTERNAL_ERROR` when a version has no add-on row
 */
export async function readComplementCandidates({
    tx,
    addonVersionIds
}: {
    readonly tx: DrizzleClient;
    readonly addonVersionIds: readonly string[];
}): Promise<ReadonlyMap<string, ComplementCandidate>> {
    if (addonVersionIds.length === 0) return new Map();
    const ids = [...addonVersionIds];
    const versions = await tx.select().from(addonVersions).where(inArray(addonVersions.id, ids));
    if (versions.length === 0) return new Map();
    const addonIds = versions.map((version) => version.addonId);
    const identities = await tx.select().from(addons).where(inArray(addons.id, addonIds));
    const products = await tx
        .select()
        .from(addonProducts)
        .where(inArray(addonProducts.addonId, addonIds));
    const entitlements = await tx
        .select()
        .from(addonVersionEntitlements)
        .where(inArray(addonVersionEntitlements.addonVersionId, ids));
    const limits = await tx
        .select()
        .from(addonVersionLimits)
        .where(inArray(addonVersionLimits.addonVersionId, ids));
    return new Map(
        versions.map((version) => {
            const identity = identities.find((row) => row.id === version.addonId);
            if (!identity) {
                throw missingAddon(`Add-on ${version.addonId} of version ${version.id} is missing`);
            }
            return [
                version.id,
                {
                    addonVersionId: version.id,
                    addonId: version.addonId,
                    slug: identity.slug,
                    name: identity.name,
                    scopeType: version.scopeType,
                    products: products.filter((row) => row.addonId === version.addonId),
                    entitlements: entitlements
                        .filter((row) => row.addonVersionId === version.id)
                        .map((row) => row.key),
                    limits: limits
                        .filter((row) => row.addonVersionId === version.id)
                        .map((row) => ({ key: row.key, value: row.value }))
                }
            ];
        })
    );
}

/** The first of scope, vertical and sale that refuses the candidate, if any. */
export function complementShelfRefusal({
    candidate,
    vertical
}: {
    readonly candidate: ComplementCandidate;
    readonly vertical: Vertical;
}) {
    if (candidate.scopeType === 'USER') return 'USER_SCOPE' as const;
    const onSale = candidate.products.find(
        (product) => product.versionId === candidate.addonVersionId && product.retiredAt === null
    );
    const product = onSale ?? candidate.products[0];
    if (product && !product.compatibleVerticals.includes(vertical))
        return 'VERTICAL_NOT_COMPATIBLE' as const;
    if (!onSale) return 'NOT_ON_SALE' as const;
    return undefined;
}

/** Whether the add-on acts on one event chosen at purchase, which a plan cannot name. */
export function needsEvent({ candidate }: { readonly candidate: ComplementCandidate }): boolean {
    return candidate.entitlements.includes(FEATURED_EVENT_ENTITLEMENT_KEY);
}

/**
 * Validates the chosen complements in the order of the spec's table and returns
 * their effects, ready for `foldPrivatePlanComplements`.
 *
 * `entitlements` are the plan's own entitlement keys: a capability is looked up
 * in them plus every key the complements add.
 *
 * @throws ServiceError `PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE` with `details.why`
 */
export async function resolveComplements({
    tx,
    vertical,
    complements,
    entitlements
}: {
    readonly tx: DrizzleClient;
    readonly vertical: Vertical;
    readonly complements: readonly {
        readonly addonVersionId: string;
        readonly quantity: number;
    }[];
    readonly entitlements: readonly string[];
}): Promise<PrivatePlanComplementInput[]> {
    const candidates = await readComplementCandidates({
        tx,
        addonVersionIds: complements.map((item) => item.addonVersionId)
    });
    const resolved = complements.map((item) => {
        const addonVersionId = item.addonVersionId.toLowerCase();
        const candidate = candidates.get(addonVersionId);
        if (!candidate) throw complementRefusal({ addonVersionId, why: 'NOT_ON_SALE' });
        const why = complementShelfRefusal({ candidate, vertical });
        if (why) throw complementRefusal({ addonVersionId, why });
        if (maxComplementQuantity(candidate) === 1 && item.quantity !== 1)
            throw complementRefusal({ addonVersionId, why: 'QUANTITY_NOT_ALLOWED' });
        return { candidate, quantity: item.quantity };
    });
    const granted = new Set([
        ...entitlements,
        ...resolved.flatMap(({ candidate }) => candidate.entitlements)
    ]);
    for (const { candidate } of resolved) {
        const { addonVersionId } = candidate;
        const capabilities = [
            ...candidate.limits.map(({ key }) => getLimitKeyCapability({ key })),
            ...candidate.entitlements.map((key) => getEntitlementKeyCapability({ key }))
        ];
        if (capabilities.some((capability) => capability && !granted.has(capability)))
            throw complementRefusal({ addonVersionId, why: 'MISSING_CAPABILITY' });
        if (needsEvent({ candidate }))
            throw complementRefusal({ addonVersionId, why: 'NEEDS_EVENT' });
    }
    return resolved.map(({ candidate, quantity }) => ({
        addonVersionId: candidate.addonVersionId,
        quantity,
        entitlements: candidate.entitlements,
        limits: candidate.limits
    }));
}
