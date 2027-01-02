import { formatCurrency } from '@repo/i18n';
import type { AdminAddonCatalogResponse } from '@repo/schemas';
import { AddonVersionContentSchema } from '@repo/schemas';
import { z } from 'zod';

/** Converts the displayed centavos to the same integer sent by the catalog editor. */
export const addonPriceSchema = z
    .string()
    .refine(
        (value) => value.trim() !== '' && Number.isInteger(Number(value)) && Number(value) > 0,
        'admin-billing.addonCatalogEditor.invalid'
    );

/** Editable add-on version data before conversion to request content. */
export const addonVersionFieldsSchema = z.object({
    validity: AddonVersionContentSchema.shape.validity,
    validityDays: z.string(),
    scopeType: AddonVersionContentSchema.shape.scopeType,
    entitlements: z.array(z.string()),
    limits: z.array(z.object({ key: z.string(), value: z.string() })),
    price: z.string()
});

/**
 * Validates converted values and the typed price in one pass, so a blank price does not hide the
 * rest of what is missing.
 */
export function checkWithPrice<Target extends z.ZodType>({
    target,
    value,
    price,
    pricePath,
    ctx
}: {
    readonly target: Target;
    readonly value: unknown;
    readonly price: string;
    readonly pricePath: readonly string[];
    readonly ctx: z.RefinementCtx;
}): z.output<Target> {
    const parsed = target.safeParse(value);
    const typed = addonPriceSchema.safeParse(price);
    if (parsed.success && typed.success) return parsed.data;
    const at = pricePath.join('.');
    const issues = [
        // The typed price says it better than the number it became, when it has something to say.
        ...(parsed.error?.issues ?? []).filter(
            ({ path }) => typed.success || path.join('.') !== at
        ),
        ...(typed.error?.issues ?? []).map(({ message }) => ({ path: [...pricePath], message }))
    ];
    for (const { path, message } of issues)
        ctx.issues.push({ code: 'custom', input: value, path, message });
    return z.NEVER;
}

/** Validates the version content and centavo amount without changing either payload. */
export const addonVersionFormSchema = addonVersionFieldsSchema.transform((draft, ctx) =>
    checkWithPrice({
        target: z.object({ content: AddonVersionContentSchema, price: z.int() }),
        value: { content: toAddonVersionContent({ draft }), price: Number(draft.price) },
        price: draft.price,
        pricePath: ['price'],
        ctx
    })
);

/** Maps version errors to the displayed rows, ignoring blanks omitted from the payload. */
export function addonVersionFieldPath({
    path,
    draft
}: {
    readonly path: string;
    readonly draft: AddonVersionDraft;
}): string {
    return submittedRowPath({
        path,
        rows: {
            entitlements: draft.entitlements.map((key) => Boolean(key.trim())),
            limits: draft.limits.map(({ key }) => Boolean(key.trim()))
        }
    });
}

/** One catalog row returned by the action 20 read endpoint. */
export type CatalogAddon = AdminAddonCatalogResponse['items'][number];
/** One immutable version returned by the action 20 read endpoint. */
export type CatalogVersion = CatalogAddon['versions'][number];
/** Editable version content before schema validation. */
export type AddonVersionDraft = {
    validity: CatalogVersion['validity'];
    validityDays: string;
    scopeType: CatalogVersion['scopeType'];
    entitlements: string[];
    limits: { key: string; value: string }[];
    price: string;
};
/** Key-by-key change shown in the publication confirmation. */
export type AddonVersionChange = {
    kind: 'added' | 'removed' | 'changed';
    key: string;
    from: string | null;
    to: string | null;
};

/** Copies a current version and price into a new editable draft. */
export function toAddonVersionDraft({
    version,
    price
}: {
    version: CatalogVersion | null;
    price: number | null;
}): AddonVersionDraft {
    return {
        validity: version?.validity ?? 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: version?.validityDays == null ? '' : String(version.validityDays),
        // HOS-2669: a new add-on starts per vertical, the scope every key works with; a per-listing
        // add-on is only valid over the photo caps and the per-listing entitlements.
        scopeType: version?.scopeType ?? 'VERTICAL_SUBSCRIPTION',
        entitlements: [...(version?.entitlements ?? [])],
        limits: version?.limits.map((item) => ({ key: item.key, value: String(item.value) })) ?? [],
        price: price == null ? '' : String(price)
    };
}

/** Converts form strings to a shape validated by AddonVersionContentSchema. */
export function toAddonVersionContent({ draft }: { draft: AddonVersionDraft }) {
    return {
        validity: draft.validity,
        validityDays: draft.validity === 'FIXED_DAYS' ? Number(draft.validityDays) : null,
        scopeType: draft.scopeType,
        entitlements: draft.entitlements.map((key) => key.trim()).filter(Boolean),
        limits: draft.limits
            .filter((item) => item.key.trim())
            .map((item) => ({ key: item.key.trim(), value: Number(item.value) }))
    };
}

/** Computes every added, removed and changed policy key plus scope, validity and price. */
export function diffAddonVersion({
    current,
    proposed,
    currentPrice,
    proposedPrice
}: {
    current: CatalogVersion;
    proposed: Pick<
        CatalogVersion,
        'entitlements' | 'limits' | 'scopeType' | 'validity' | 'validityDays'
    >;
    currentPrice: number;
    proposedPrice: number;
}): AddonVersionChange[] {
    const before = new Map<string, string>();
    const after = new Map<string, string>();
    for (const key of current.entitlements) before.set(`entitlement:${key}`, key);
    for (const key of proposed.entitlements) after.set(`entitlement:${key}`, key);
    for (const item of current.limits) before.set(`limit:${item.key}`, String(item.value));
    for (const item of proposed.limits) after.set(`limit:${item.key}`, String(item.value));
    before.set('scope', current.scopeType);
    after.set('scope', proposed.scopeType);
    before.set('validity', `${current.validity}:${current.validityDays ?? ''}`);
    after.set('validity', `${proposed.validity}:${proposed.validityDays ?? ''}`);
    before.set(
        'price',
        formatCurrency({ value: currentPrice / 100, locale: 'es-AR', currency: 'ARS' })
    );
    after.set(
        'price',
        formatCurrency({ value: proposedPrice / 100, locale: 'es-AR', currency: 'ARS' })
    );
    return [...new Set([...before.keys(), ...after.keys()])]
        .sort()
        .flatMap((key): AddonVersionChange[] => {
            const from = before.get(key) ?? null;
            const to = after.get(key) ?? null;
            if (from === to) return [];
            return [
                {
                    kind: from === null ? 'added' : to === null ? 'removed' : 'changed',
                    key,
                    from,
                    to
                }
            ];
        });
}

import { submittedRowPath } from '@/lib/forms/submitted-row-path';
