import type { TranslationKey } from '@repo/i18n';
import type { AddonVersionPublicationConfirmationSchema } from '@repo/schemas';
import { useId, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { describeError } from '@/lib/errors';
import { isApiError } from '@/lib/errors/api-error';
import { FieldNotice, SubmitNotice, useAppForm } from '@/lib/forms';
import { AddonVersionFields } from './AddonVersionFields';
import { AddonVersionReview } from './AddonVersionReview';
import { useCreateAddonVersion, usePreviewAddonVersion } from './hooks/useAddonCatalog';
import {
    addonVersionFieldPath,
    addonVersionFormSchema,
    type CatalogAddon,
    toAddonVersionDraft
} from './lib/addon-version-draft';

const RejectionSchema = z.object({ error: z.object({ reason: z.string().optional() }) });

/** Creates an immutable version, previews it and keeps the same version on retry. */
export function AddonVersionForm({
    addon,
    onCancel,
    onPublished
}: {
    addon: CatalogAddon;
    onCancel: () => void;
    onPublished: () => void;
}) {
    const { t } = useTranslations();
    const priceId = useId();
    const tr = (key: string, values?: Record<string, string | number>) =>
        t(`admin-billing.addonCatalogEditor.${key}` as TranslationKey, values);
    const product = addon.product;
    const current = addon.versions.find((version) => version.id === product?.versionId);
    const create = useCreateAddonVersion();
    const preview = usePreviewAddonVersion();
    const [createdVersionId, setCreatedVersionId] = useState<string | null>(null);
    const [review, setReview] = useState<{
        confirmation: z.infer<typeof AddonVersionPublicationConfirmationSchema>;
        proposed: NonNullable<typeof current>;
    } | null>(null);
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: addonVersionFormSchema,
        fieldPath: (path, draft) =>
            addonVersionFieldPath({ path: path.replace(/^content\./, ''), draft }),
        resetOnSuccess: false,
        defaultValues: toAddonVersionDraft({
            version: current ?? null,
            price: product?.price ?? null
        }),
        onSave: async ({ content, price }) => {
            if (!product || !current) return;
            const versionId =
                createdVersionId ?? (await create.mutateAsync({ addonId: addon.id, content })).id;
            if (!createdVersionId) setCreatedVersionId(versionId);
            const confirmation = await preview.mutateAsync({
                productId: product.id,
                input: { addonVersionId: versionId, price }
            });
            setReview({
                confirmation,
                proposed: { ...current, ...content, id: versionId }
            });
        },
        onSaveError: ({ error: reason }) => {
            const rejection = isApiError(reason) ? RejectionSchema.safeParse(reason.body) : null;
            const liveConflict =
                rejection?.success &&
                rejection.data.error.reason === 'ADDON_PRODUCT_HAS_LIVE_INSTANCES';
            return liveConflict && current
                ? tr('livePriceConflict', { count: current.liveInstances })
                : describeError({
                      error: reason,
                      t,
                      fallback: tr('genericError'),
                      wrapReason: (message) => tr('rejected', { message })
                  });
        }
    });
    if (!product || !current) return <p>{tr('noProduct')}</p>;
    return (
        <section className="space-y-4 rounded-md border p-4">
            <h3 className="font-semibold">{tr('newVersionTitle', { name: addon.name })}</h3>
            {review ? (
                <AddonVersionReview
                    addon={addon}
                    current={current}
                    proposed={review.proposed}
                    confirmation={review.confirmation}
                    onBack={() => setReview(null)}
                    onPublished={onPublished}
                />
            ) : (
                <form
                    className="space-y-4"
                    {...formProps}
                >
                    {createdVersionId ? (
                        <p role="status">{tr('versionRetry', { name: addon.name })}</p>
                    ) : null}
                    <div className={createdVersionId ? 'pointer-events-none opacity-60' : ''}>
                        <form.Subscribe selector={(state) => state.values}>
                            {(draft) => (
                                <AddonVersionFields
                                    draft={draft}
                                    errors={errors}
                                    disabled={!!createdVersionId}
                                    onChange={(next) => {
                                        form.setFieldValue('validity', next.validity);
                                        form.setFieldValue('validityDays', next.validityDays);
                                        form.setFieldValue('scopeType', next.scopeType);
                                        form.setFieldValue('entitlements', next.entitlements);
                                        form.setFieldValue('limits', next.limits);
                                    }}
                                />
                            )}
                        </form.Subscribe>
                    </div>
                    <form.Field name="price">
                        {(field) => (
                            <label
                                htmlFor={priceId}
                                className="block space-y-1 text-sm"
                            >
                                {tr('price')}
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <input
                                            {...props}
                                            id={priceId}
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
                    <p>
                        {tr('verticalsReadOnly', {
                            verticals: product.compatibleVerticals
                                .map((vertical) => tr(`verticalNames.${vertical}`))
                                .join(', ')
                        })}
                    </p>
                    <SubmitNotice {...noticeProps} />
                    <div className="flex gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onCancel}
                        >
                            {tr('back')}
                        </Button>
                        <Button
                            data-testid="addon-version-preview"
                            type="submit"
                            disabled={isSubmitting || create.isPending || preview.isPending}
                        >
                            {tr('preview')}
                        </Button>
                    </div>
                </form>
            )}
        </section>
    );
}
