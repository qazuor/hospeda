import type { TranslationKey } from '@repo/i18n';
import {
    CreateAddonProductRequestSchema,
    CreateAddonRequestSchema,
    VerticalEnum
} from '@repo/schemas';
import { useId, useRef, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { hasFormChanges } from '@/lib/form-changes';
import { FieldNotice, SubmitNotice, useAppForm } from '@/lib/forms';
import { AddonVersionFields } from './AddonVersionFields';
import { useCreateAddon, useCreateAddonProduct } from './hooks/useAddonCatalog';
import { addonCatalogErrorMessage } from './lib/addon-catalog-error';
import {
    addonPriceSchema,
    addonVersionFieldPath,
    addonVersionFieldsSchema,
    toAddonVersionContent,
    toAddonVersionDraft
} from './lib/addon-version-draft';

const pendingId = '00000000-0000-4000-8000-000000000000';
const createAddonTarget = z.object({
    addon: CreateAddonRequestSchema,
    product: CreateAddonProductRequestSchema
});
/** One pass: a blank price must not hide that the slug and the name are missing too. */
const createAddonSchema = z
    .object({
        slug: z.string(),
        name: z.string(),
        description: z.string(),
        version: addonVersionFieldsSchema.extend({ price: z.string() }),
        chargeKind: CreateAddonProductRequestSchema.shape.chargeKind,
        cycle: CreateAddonProductRequestSchema.shape.cycle.unwrap(),
        verticals: z.array(z.enum(VerticalEnum))
    })
    .transform((value, ctx) => {
        const parsed = createAddonTarget.safeParse({
            addon: {
                slug: value.slug.trim(),
                name: value.name.trim(),
                description: value.description.trim() || null,
                firstVersion: toAddonVersionContent({ draft: value.version })
            },
            product: {
                addonId: pendingId,
                versionId: pendingId,
                price: Number(value.version.price),
                chargeKind: value.chargeKind,
                cycle: value.chargeKind === 'PERIODICO' ? value.cycle : null,
                compatibleVerticals: value.verticals
            }
        });
        const price = addonPriceSchema.safeParse(value.version.price);
        if (parsed.success && price.success) return parsed.data;
        const issues = [
            ...(parsed.error?.issues ?? []).filter(
                ({ path }) => path.join('.') !== 'product.price'
            ),
            ...(price.error?.issues ?? []).map((issue) => ({
                ...issue,
                path: ['product', 'price']
            }))
        ];
        for (const { path, message } of issues)
            ctx.issues.push({ code: 'custom', input: value, path, message });
        return z.NEVER;
    });

type CreateValues = {
    slug: string;
    name: string;
    description: string;
    version: ReturnType<typeof toAddonVersionDraft>;
    chargeKind: 'PERIODICO' | 'UNA_VEZ';
    cycle: 'monthly' | 'quarterly' | 'semiannual' | 'annual';
    verticals: VerticalEnum[];
};

/** Creates addon identity, first version and product with a resumable second step. */
export function CreateAddonDialog({
    open,
    onOpenChange,
    onCreated
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onCreated: (name: string) => void;
}) {
    const { t } = useTranslations();
    const id = useId();
    const tr = (key: string, values?: Record<string, string | number>) =>
        t(`admin-billing.addonCatalogEditor.${key}` as TranslationKey, values);
    const createAddon = useCreateAddon();
    const createProduct = useCreateAddonProduct();
    const [created, setCreated] = useState<{ addonId: string; versionId: string } | null>(null);
    const productAttempted = useRef(false);
    const defaultValues: CreateValues = {
        slug: '',
        name: '',
        description: '',
        version: toAddonVersionDraft({ version: null, price: null }),
        chargeKind: 'PERIODICO',
        cycle: 'monthly',
        verticals: [VerticalEnum.ACCOMMODATION]
    };
    const { form, formProps, noticeProps, errors, isSubmitting, clearNotice } = useAppForm({
        schema: createAddonSchema,
        fieldPath: (path, values) => {
            const field = path
                .replace(/^(?:addon|product)\./, '')
                .replace(/^firstVersion\./, 'version.')
                .replace(/^(?:compatibleVerticals|verticals)(?:\[\d+\]|\.\d+)?$/, 'verticals')
                .replace(/^price$/, 'version.price');
            return field.startsWith('version.')
                ? `version.${addonVersionFieldPath({ path: field.slice('version.'.length), draft: values.version })}`
                : field;
        },
        defaultValues,
        onSave: async ({ addon, product }) => {
            productAttempted.current = Boolean(created);
            let ids = created;
            if (!ids) {
                const result = await createAddon.mutateAsync(addon);
                ids = { addonId: result.addon.id, versionId: result.version.id };
                setCreated(ids);
            }
            productAttempted.current = true;
            await createProduct.mutateAsync({ ...product, ...ids });
            setCreated(null);
            onCreated(addon.name);
            onOpenChange(false);
        },
        onSaveError: ({ error }) =>
            addonCatalogErrorMessage({
                error,
                t,
                fallback: productAttempted.current ? tr('productFailed') : tr('genericError')
            })
    });
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        // Once the add-on exists nothing is lost on close: the draft stays for the product retry.
        isDirty: () => !created && hasFormChanges({ form }),
        isPending: isSubmitting || createAddon.isPending || createProduct.isPending,
        onOpenChange: (next) => {
            if (!next && !created) {
                form.reset();
                clearNotice();
            }
            onOpenChange(next);
        }
    });
    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{tr('createTitle')}</DialogTitle>
                    <DialogDescription>{tr('createIntro')}</DialogDescription>
                </DialogHeader>
                <form
                    className="space-y-4"
                    {...formProps}
                >
                    {created ? (
                        <p role="status">
                            {tr('productRetry', { name: form.state.values.name.trim() })}
                        </p>
                    ) : null}
                    <div className="grid gap-3 sm:grid-cols-2">
                        <form.Field name="slug">
                            {(field) => (
                                <label
                                    htmlFor={`${id}-slug`}
                                    className="space-y-1 text-sm"
                                >
                                    {tr('slug')}
                                    <FieldNotice
                                        name={field.name}
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <input
                                                {...props}
                                                id={`${id}-slug`}
                                                className="h-10 w-full rounded-md border bg-background px-3"
                                                disabled={!!created}
                                                value={field.state.value}
                                                onChange={(event) =>
                                                    field.handleChange(event.target.value)
                                                }
                                            />
                                        )}
                                    </FieldNotice>
                                </label>
                            )}
                        </form.Field>
                        <form.Field name="name">
                            {(field) => (
                                <label
                                    htmlFor={`${id}-name`}
                                    className="space-y-1 text-sm"
                                >
                                    {tr('name')}
                                    <FieldNotice
                                        name={field.name}
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <input
                                                {...props}
                                                id={`${id}-name`}
                                                className="h-10 w-full rounded-md border bg-background px-3"
                                                disabled={!!created}
                                                value={field.state.value}
                                                onChange={(event) =>
                                                    field.handleChange(event.target.value)
                                                }
                                            />
                                        )}
                                    </FieldNotice>
                                </label>
                            )}
                        </form.Field>
                    </div>
                    <form.Field name="description">
                        {(field) => (
                            <label
                                htmlFor={`${id}-description`}
                                className="block space-y-1 text-sm"
                            >
                                {tr('description')}
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <textarea
                                            {...props}
                                            id={`${id}-description`}
                                            className="w-full rounded-md border bg-background p-3"
                                            disabled={!!created}
                                            value={field.state.value}
                                            onChange={(event) =>
                                                field.handleChange(event.target.value)
                                            }
                                        />
                                    )}
                                </FieldNotice>
                            </label>
                        )}
                    </form.Field>
                    <form.Subscribe selector={(state) => state.values.version}>
                        {(draft) => (
                            <div className={created ? 'pointer-events-none opacity-60' : ''}>
                                <AddonVersionFields
                                    draft={draft}
                                    errors={errors}
                                    pathPrefix="version."
                                    onChange={(next) => form.setFieldValue('version', next)}
                                    disabled={!!created}
                                />
                            </div>
                        )}
                    </form.Subscribe>
                    <form.Field name="version.price">
                        {(field) => (
                            <label
                                htmlFor={`${id}-price`}
                                className="block space-y-1 text-sm"
                            >
                                {tr('price')}
                                <FieldNotice
                                    name="version.price"
                                    errors={errors}
                                >
                                    {(props) => (
                                        <input
                                            {...props}
                                            id={`${id}-price`}
                                            className="h-10 w-full rounded-md border bg-background px-3"
                                            type="number"
                                            min="1"
                                            value={field.state.value}
                                            onChange={(event) =>
                                                field.handleChange(event.target.value)
                                            }
                                        />
                                    )}
                                </FieldNotice>
                            </label>
                        )}
                    </form.Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <form.Field name="chargeKind">
                            {(field) => (
                                <label
                                    htmlFor={`${id}-kind`}
                                    className="space-y-1 text-sm"
                                >
                                    {tr('chargeKind')}
                                    <FieldNotice
                                        name={field.name}
                                        errors={errors}
                                    >
                                        {(props) => (
                                            <select
                                                {...props}
                                                id={`${id}-kind`}
                                                className="h-10 w-full rounded-md border bg-background px-3"
                                                value={field.state.value}
                                                onChange={(event) =>
                                                    field.handleChange(
                                                        event.target
                                                            .value as CreateValues['chargeKind']
                                                    )
                                                }
                                            >
                                                <option value="PERIODICO">{tr('recurring')}</option>
                                                <option value="UNA_VEZ">{tr('oneTime')}</option>
                                            </select>
                                        )}
                                    </FieldNotice>
                                </label>
                            )}
                        </form.Field>
                        <form.Subscribe selector={(state) => state.values.chargeKind}>
                            {(chargeKind) =>
                                chargeKind === 'UNA_VEZ' ? (
                                    <p className="text-sm">{tr('oneTimeWebNote')}</p>
                                ) : (
                                    <form.Field name="cycle">
                                        {(field) => (
                                            <label
                                                htmlFor={`${id}-cycle`}
                                                className="space-y-1 text-sm"
                                            >
                                                {tr('cycle')}
                                                <FieldNotice
                                                    name={field.name}
                                                    errors={errors}
                                                >
                                                    {(props) => (
                                                        <select
                                                            {...props}
                                                            id={`${id}-cycle`}
                                                            className="h-10 w-full rounded-md border bg-background px-3"
                                                            value={field.state.value}
                                                            onChange={(event) =>
                                                                field.handleChange(
                                                                    event.target
                                                                        .value as CreateValues['cycle']
                                                                )
                                                            }
                                                        >
                                                            {(
                                                                [
                                                                    'monthly',
                                                                    'quarterly',
                                                                    'semiannual',
                                                                    'annual'
                                                                ] as const
                                                            ).map((cycle) => (
                                                                <option
                                                                    key={cycle}
                                                                    value={cycle}
                                                                >
                                                                    {tr(`cycles.${cycle}`)}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    )}
                                                </FieldNotice>
                                            </label>
                                        )}
                                    </form.Field>
                                )
                            }
                        </form.Subscribe>
                    </div>
                    <fieldset className="rounded-md border p-3">
                        <legend>{tr('verticals')}</legend>
                        <form.Subscribe selector={(state) => state.values.verticals}>
                            {(verticals) => (
                                <div className="flex flex-wrap gap-3">
                                    {Object.values(VerticalEnum).map((vertical) => (
                                        <label
                                            key={vertical}
                                            htmlFor={`${id}-${vertical}`}
                                            className="flex items-center gap-2 text-sm"
                                        >
                                            <FieldNotice
                                                name="verticals"
                                                errors={errors}
                                            >
                                                {(props) => (
                                                    <input
                                                        {...props}
                                                        id={`${id}-${vertical}`}
                                                        type="checkbox"
                                                        checked={verticals.includes(vertical)}
                                                        onChange={(event) =>
                                                            form.setFieldValue(
                                                                'verticals',
                                                                event.target.checked
                                                                    ? [...verticals, vertical]
                                                                    : verticals.filter(
                                                                          (value) =>
                                                                              value !== vertical
                                                                      )
                                                            )
                                                        }
                                                    />
                                                )}
                                            </FieldNotice>
                                            {tr(`verticalNames.${vertical}`)}
                                        </label>
                                    ))}
                                </div>
                            )}
                        </form.Subscribe>
                    </fieldset>
                    <SubmitNotice {...noticeProps} />
                    <Button
                        data-testid="addon-create-submit"
                        type="submit"
                        disabled={isSubmitting || createAddon.isPending || createProduct.isPending}
                    >
                        {created ? tr('retryProduct') : tr('create')}
                    </Button>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
