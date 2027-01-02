import type { TranslationKey } from '@repo/i18n';
import type {
    AdminCatalogPlan,
    PlanPublicationConfirmation,
    PlanVersionContentInput,
    PublishedPlanVersion
} from '@repo/schemas';
import { BillingCycleSchema, PlanVersionContentSchema } from '@repo/schemas';
import { useId, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { describeError } from '@/lib/errors';
import { isApiError } from '@/lib/errors/api-error';
import { FieldNotice, SubmitNotice, useAppForm } from '@/lib/forms';
import { submittedRowPath } from '@/lib/forms/submitted-row-path';
import { usePreviewPlanVersion } from '../hooks/usePlanCatalog';
import { type PlanVersionDraft, toContent, toDraft } from '../lib/plan-version-draft';
import { PlanVersionCyclePrices } from './PlanVersionCyclePrices';
import { PlanVersionKeyRows } from './PlanVersionKeyRows';
import { PlanVersionReview } from './PlanVersionReview';

function planVersionSchema({ priced }: { readonly priced: boolean }) {
    const numberText = z
        .string()
        .trim()
        .min(1, 'admin-billing.planCatalogEditor.errors.emptyRequiredNumber');
    return z
        .object({
            rank: numberText,
            trialDays: numberText,
            graceDays: numberText,
            sellable: z.boolean(),
            allowsPause: z.boolean(),
            inheritsTouristVip: z.boolean(),
            cycles: z.array(BillingCycleSchema),
            prices: z.partialRecord(BillingCycleSchema, z.string()),
            entitlements: z.array(
                z.object({
                    rowId: z.string(),
                    key: z.string(),
                    planQuota: z.string(),
                    trialQuota: z.string()
                })
            ),
            limits: z.array(z.object({ rowId: z.string(), key: z.string(), value: z.string() }))
        })
        .superRefine((draft, ctx) => {
            if (!priced || !draft.sellable) return;
            const message = 'admin-billing.planCatalogEditor.errors.missingPrice';
            if (draft.cycles.length === 0)
                ctx.addIssue({ code: 'custom', path: ['cycles'], message });
            for (const cycle of draft.cycles) {
                if (!draft.prices[cycle]?.trim())
                    ctx.addIssue({ code: 'custom', path: ['prices', cycle], message });
            }
        })
        .transform(
            (value): z.input<typeof PlanVersionContentSchema> =>
                toContent({ draft: priced ? value : { ...value, prices: {} } })
        )
        .pipe(PlanVersionContentSchema);
}

type PlanVersionFormApi = ReturnType<
    typeof useAppForm<PlanVersionDraft, PlanVersionContentInput>
>['form'];

/** Edits a plan version, previews the full payload, and hosts its review step. */
export function PlanVersionForm({
    plan,
    onCancel,
    onPublished
}: {
    readonly plan: AdminCatalogPlan;
    readonly onCancel: () => void;
    readonly onPublished: (version: PublishedPlanVersion) => void;
}) {
    const { t } = useTranslations();
    const tr = (key: string, values?: Record<string, string | number>) =>
        t(key as TranslationKey, values);
    const root = 'admin-billing.planCatalogEditor.';
    const initial = toDraft({ currentVersion: plan.currentVersion });
    const preview = usePreviewPlanVersion();
    const [review, setReview] = useState<{
        content: PlanVersionContentInput;
        confirmation: PlanPublicationConfirmation;
    } | null>(null);
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: planVersionSchema({ priced: plan.role === null }),
        fieldPath: (path, values) => {
            if (/^cycles(?:\[\d+\]|\.\d+)$/.test(path)) return 'cycles';
            const index = /^prices(?:\[(\d+)\]|\.(\d+))\.(?:amount|cycle)$/.exec(path);
            if (index) {
                const cycle = values.cycles.filter((item) => values.prices[item]?.trim())[
                    Number(index[1] ?? index[2])
                ];
                return cycle ? `prices.${cycle}` : path;
            }
            return submittedRowPath({
                path,
                rows: {
                    entitlements: values.entitlements.map(({ key }) => Boolean(key.trim())),
                    limits: values.limits.map(({ key }) => Boolean(key.trim()))
                }
            });
        },
        defaultValues: initial,
        resetOnSuccess: false,
        onSave: async (content) => {
            const confirmation = await preview.mutateAsync({ planId: plan.planId, content });
            setReview({ content, confirmation });
        },
        onSaveError: ({ error: reason }) => {
            if (isApiError(reason) && reason.status === 403) return tr(`${root}errors.forbidden`);
            return describeError({
                error: reason,
                t,
                fallback: tr(`${root}errors.generic`),
                wrapReason: (message) => tr(`${root}errors.rejected`, { message })
            });
        }
    });
    return (
        <section
            data-testid={`plan-version-form-${plan.planId}`}
            className="space-y-4 rounded-md border p-4"
        >
            <h3 className="font-semibold">{tr(`${root}form.title`, { name: plan.name })}</h3>
            <p className="text-muted-foreground text-sm">{tr(`${root}form.current`)}</p>
            <CurrentVersionSummary plan={plan} />
            {review ? (
                <PlanVersionReview
                    planId={plan.planId}
                    content={review.content}
                    confirmation={review.confirmation}
                    onBack={() => {
                        setReview(null);
                    }}
                    onPublished={onPublished}
                />
            ) : (
                <form
                    className="space-y-4"
                    {...formProps}
                >
                    <div className="grid gap-4 sm:grid-cols-2">
                        <FormNumberField
                            form={form}
                            errors={errors}
                            name="rank"
                            label={tr(`${root}columns.rank`)}
                        />
                        <FormNumberField
                            form={form}
                            errors={errors}
                            name="trialDays"
                            label={tr(`${root}columns.trialDays`)}
                        />
                        <FormNumberField
                            form={form}
                            errors={errors}
                            name="graceDays"
                            label={tr(`${root}columns.graceDays`)}
                        />
                    </div>
                    <div className="flex flex-wrap gap-5">
                        <FormBooleanField
                            form={form}
                            errors={errors}
                            name="sellable"
                            label={tr(`${root}columns.sellable`)}
                        />
                        <FormBooleanField
                            form={form}
                            errors={errors}
                            name="allowsPause"
                            label={tr(`${root}columns.allowsPause`)}
                        />
                        <FormBooleanField
                            form={form}
                            errors={errors}
                            name="inheritsTouristVip"
                            label={tr(`${root}columns.inheritsTouristVip`)}
                        />
                    </div>
                    <form.Subscribe
                        selector={(state) => ({
                            cycles: state.values.cycles,
                            prices: state.values.prices
                        })}
                    >
                        {({ cycles, prices }) => (
                            <PlanVersionCyclePrices
                                errors={errors}
                                cycles={cycles}
                                prices={prices}
                                onCyclesChange={(next) => form.setFieldValue('cycles', next)}
                                onPricesChange={(next) => form.setFieldValue('prices', next)}
                                priced={plan.role === null}
                            />
                        )}
                    </form.Subscribe>
                    <form.Subscribe selector={(state) => state.values}>
                        {(draft) => (
                            <PlanVersionKeyRows
                                draft={draft}
                                errors={errors}
                                setDraft={(value) => {
                                    form.setFieldValue('entitlements', value.entitlements);
                                    form.setFieldValue('limits', value.limits);
                                }}
                                trialRole={plan.role === 'trial'}
                            />
                        )}
                    </form.Subscribe>
                    <SubmitNotice {...noticeProps} />
                    <div className="flex gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onCancel}
                        >
                            {tr(`${root}form.cancel`)}
                        </Button>
                        <Button
                            type="submit"
                            disabled={isSubmitting || preview.isPending}
                        >
                            {tr(`${root}form.review`)}
                        </Button>
                    </div>
                </form>
            )}
        </section>
    );
}

function FormNumberField({
    form,
    errors,
    name,
    label
}: {
    readonly form: PlanVersionFormApi;
    readonly errors: Readonly<Record<string, string>>;
    readonly name: 'rank' | 'trialDays' | 'graceDays';
    readonly label: string;
}) {
    const id = useId();
    return (
        <form.Field name={name}>
            {(field) => (
                <label
                    htmlFor={id}
                    className="space-y-1 text-sm"
                >
                    {label}
                    <FieldNotice
                        name={field.name}
                        errors={errors}
                    >
                        {(props) => (
                            <input
                                {...props}
                                id={id}
                                className="h-10 w-full rounded-md border bg-background px-3"
                                type="number"
                                value={field.state.value}
                                onChange={(event) => field.handleChange(event.target.value)}
                            />
                        )}
                    </FieldNotice>
                </label>
            )}
        </form.Field>
    );
}

function FormBooleanField({
    form,
    errors,
    name,
    label
}: {
    readonly form: PlanVersionFormApi;
    readonly errors: Readonly<Record<string, string>>;
    readonly name: 'sellable' | 'allowsPause' | 'inheritsTouristVip';
    readonly label: string;
}) {
    const id = useId();
    return (
        <form.Field name={name}>
            {(field) => (
                <label
                    htmlFor={id}
                    className="flex items-center gap-2"
                >
                    <FieldNotice
                        name={field.name}
                        errors={errors}
                    >
                        {(props) => (
                            <input
                                {...props}
                                id={id}
                                type="checkbox"
                                checked={field.state.value}
                                onChange={(event) => field.handleChange(event.target.checked)}
                            />
                        )}
                    </FieldNotice>
                    {label}
                </label>
            )}
        </form.Field>
    );
}

function CurrentVersionSummary({ plan }: { readonly plan: AdminCatalogPlan }) {
    const { t } = useTranslations();
    const tr = (key: string) => t(key as TranslationKey);
    const root = 'admin-billing.planCatalogEditor.';
    const version = plan.currentVersion;
    if (!version) return <p className="text-sm">{tr(`${root}noCurrentVersion`)}</p>;
    return (
        <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div>
                <dt>{tr(`${root}columns.rank`)}</dt>
                <dd>{version.rank}</dd>
            </div>
            <div>
                <dt>{tr(`${root}columns.trialDays`)}</dt>
                <dd>{version.trialDays}</dd>
            </div>
            <div>
                <dt>{tr(`${root}columns.graceDays`)}</dt>
                <dd>{version.graceDays}</dd>
            </div>
            <div>
                <dt>{tr(`${root}columns.cycles`)}</dt>
                <dd>{version.cycles.map((cycle) => tr(`${root}cycles.${cycle}`)).join(', ')}</dd>
            </div>
            <div className="col-span-full">
                <dt>
                    {tr(`${root}columns.entitlements`)} / {tr(`${root}columns.limits`)}
                </dt>
                <dd>
                    {[
                        ...version.entitlements.map(
                            (item) =>
                                `${item.key}${item.planQuota != null || item.trialQuota != null ? ` (${item.planQuota ?? '—'} / ${item.trialQuota ?? '—'})` : ''}`
                        ),
                        ...version.limits.map((item) => `${item.key}: ${item.value}`)
                    ].join(', ') || '—'}
                </dd>
            </div>
        </dl>
    );
}
