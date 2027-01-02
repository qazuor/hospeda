/**
 * From an accepted proposal to the agreement wizard (HOS-3330, HOS-3331). Pure: nothing here
 * reads or writes.
 */

import {
    type CommercialProposalConversion,
    type CommercialProposalLine,
    type CreatePrivatePlanRequest,
    getCatalogKey,
    type PrivatePlanListResponse,
    type PrivatePlanOptionsResponse
} from '@repo/schemas';
import { foldPrivatePlanComplements } from '@repo/verticals';

type BasePlan = PrivatePlanOptionsResponse['basePlans'][number];
type PrivatePlan = PrivatePlanListResponse['plans'][number];
type PrivatePlanContent = Omit<CreatePrivatePlanRequest, 'name' | 'slug'>;

const PLAN_NAME_MAX = 120;
const PLAN_SLUG_MAX = 64;
const TRADE_NAME_MAX = 120;
const CUSTOMER_NAME_MAX = 100;

const isCommercial = ({ key }: { readonly key: string }) =>
    getCatalogKey({ key })?.keyClass === 'COMMERCIAL';

/**
 * The public plan a line starts from, or `null` when it is no longer among the options.
 *
 * @param input - The line and the server's base plans of its vertical
 */
export function findLineBasePlan({
    line,
    options
}: {
    readonly line: CommercialProposalLine;
    readonly options: PrivatePlanOptionsResponse;
}): BasePlan | null {
    return options.basePlans.find((plan) => plan.planId === line.planId) ?? null;
}

/**
 * What the private plan of a line holds, WITHOUT its complements: the server folds them once
 * (D39). A proposal only quotes commercial keys, so every other key of the base plan is kept.
 *
 * @param input - The accepted line and its public base plan
 */
export function toPrivatePlanContent({
    line,
    base
}: {
    readonly line: CommercialProposalLine;
    readonly base: BasePlan;
}): PrivatePlanContent {
    return {
        vertical: line.vertical,
        basePlanVersionId: line.planVersionId,
        inheritsTouristVip: base.inheritsTouristVip,
        entitlements: [
            ...base.entitlements.filter((row) => !isCommercial(row)),
            ...line.entitlements.map(({ key, quota }) => ({ key, planQuota: quota }))
        ],
        limits: [
            ...base.limits.filter((row) => !isCommercial(row)),
            ...line.limits.map(({ key, value }) => ({ key, value }))
        ],
        complements: line.complements.map(({ addonVersionId, quantity }) => ({
            addonVersionId,
            quantity
        }))
    };
}

/**
 * The request that creates the private plan of a line.
 *
 * @param input - The accepted line, its public base plan and the name staff confirmed
 */
export function toPrivatePlanRequest({
    line,
    base,
    name
}: {
    readonly line: CommercialProposalLine;
    readonly base: BasePlan;
    readonly name: string;
}): CreatePrivatePlanRequest {
    return {
        ...toPrivatePlanContent({ line, base }),
        name: name.trim(),
        slug: privatePlanSlug({ name })
    };
}

/** Slug of a plan name: lowercase ASCII words joined with dashes. */
export function privatePlanSlug({ name }: { readonly name: string }): string {
    return name
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, PLAN_SLUG_MAX)
        .replace(/^-+|-+$/g, '');
}

/** Cuts a suggested name to the longest a plan admits. */
export function clipPlanName({ name }: { readonly name: string }): string {
    return name.slice(0, PLAN_NAME_MAX).trim();
}

const canonical = (rows: readonly string[]) => JSON.stringify([...rows].sort());

/**
 * A private plan that grants exactly what the line would create: same public origin, Tourist
 * VIP, features, limits and complements. In doubt (an add-on that can no longer be read, or a
 * fold that fails) nothing is presented as equal.
 *
 * @param input - The line, its base plan, the complements' grants and the existing private plans
 */
export function findEqualPrivatePlan({
    line,
    base,
    options,
    plans
}: {
    readonly line: CommercialProposalLine;
    readonly base: BasePlan;
    readonly options: PrivatePlanOptionsResponse;
    readonly plans: readonly PrivatePlan[];
}): PrivatePlan | null {
    const content = toPrivatePlanContent({ line, base });
    const complements = content.complements.flatMap((row) => {
        const option = options.complements.find(
            (item) => item.addonVersionId === row.addonVersionId
        );
        return option ? [{ ...row, ...option.grants }] : [];
    });
    if (complements.length !== content.complements.length) return null;
    const folded = foldPrivatePlanComplements({
        entitlements: content.entitlements.map(({ key, planQuota }) => ({
            key,
            planQuota: planQuota ?? null
        })),
        limits: content.limits,
        complements
    });
    if (!folded.ok) return null;
    const signature = (input: {
        readonly entitlements: readonly { key: string; planQuota: number | null }[];
        readonly limits: readonly { key: string; value: number }[];
        readonly complements: readonly { addonVersionId: string; quantity: number }[];
    }) =>
        [
            canonical(input.entitlements.map((row) => `${row.key}=${row.planQuota}`)),
            canonical(input.limits.map((row) => `${row.key}=${row.value}`)),
            canonical(input.complements.map((row) => `${row.addonVersionId}x${row.quantity}`))
        ].join('|');
    const wanted = signature({ ...folded, complements: content.complements });
    return (
        plans.find(
            (plan) =>
                plan.vertical === line.vertical &&
                plan.originPlan.planId === line.planId &&
                plan.currentVersion.inheritsTouristVip === content.inheritsTouristVip &&
                signature(plan.currentVersion) === wanted
        ) ?? null
    );
}

/** The account the agreement is for, as resolved by P17. */
export type ConversionCustomer =
    | { readonly kind: 'EXISTING'; readonly userId: string }
    | { readonly kind: 'NEW' };

/**
 * The data the agreement wizard opens with (AC-6.1). Lines come without a plan: staff confirms
 * the private plan of each one there. A new customer is not declared to have asked for the
 * account; staff says so in the wizard.
 *
 * @param input - The accepted proposal and the resolved customer
 */
export function proposalToAgreementDraft({
    conversion,
    customer
}: {
    readonly conversion: CommercialProposalConversion;
    readonly customer: ConversionCustomer;
}) {
    const { recipientEmail, recipientName } = conversion.customer;
    return {
        proposalId: conversion.id,
        customer:
            customer.kind === 'EXISTING'
                ? customer
                : {
                      kind: 'NEW' as const,
                      email: recipientEmail,
                      name: recipientName.slice(0, CUSTOMER_NAME_MAX).trim(),
                      customerAsked: false
                  },
        tradeName: conversion.tradeName.slice(0, TRADE_NAME_MAX).trim(),
        internalNotes: '',
        lines: conversion.lines.map(({ vertical }) => ({ vertical, planVersionId: '' })),
        items: [...conversion.items],
        paymentMethod: conversion.paymentMethod,
        cycle: conversion.cycle,
        amountMinor: conversion.amountMinor,
        graceDays: null
    };
}
