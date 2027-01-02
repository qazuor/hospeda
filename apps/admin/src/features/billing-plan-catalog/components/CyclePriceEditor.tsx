import type { TranslationKey } from '@repo/i18n';
import type { BillingCycle, CyclePriceConfirmation } from '@repo/schemas';
import { CyclePricePreviewRequestSchema } from '@repo/schemas';
import { useId, useRef, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors/api-error';
import { FieldNotice, SubmitNotice, useAppForm } from '@/lib/forms';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { usePreviewCyclePrice, useSetCyclePrice } from '../hooks/usePlanCatalog';

const EDITABLE_CYCLES = ['monthly', 'annual'] as const satisfies readonly BillingCycle[];

function createCyclePriceFormSchema({ planVersionId }: { readonly planVersionId: string }) {
    return z
        .object({
            cycle: z.enum(EDITABLE_CYCLES),
            // Any spelling of a positive integer the number input yields: "100.0", "1e5".
            amount: z
                .string()
                .refine(
                    (amount) => Number.isInteger(Number(amount)) && Number(amount) > 0,
                    'admin-billing.planCatalogEditor.cyclePrice.invalid'
                )
        })
        .transform(
            ({ cycle, amount }): z.input<typeof CyclePricePreviewRequestSchema> => ({
                planVersionId,
                cycle,
                amount: Number(amount)
            })
        )
        .pipe(CyclePricePreviewRequestSchema);
}

function rejectionReason(error: unknown): string | null {
    if (!isApiError(error)) return null;
    const body = error.body as { readonly error?: { readonly reason?: unknown } } | undefined;
    const reason = body?.error?.reason;
    return typeof reason === 'string' ? reason : null;
}

/**
 * Edits one monthly or annual price through an explicit preview and confirmation. Both cycles are
 * offered even when the version has no price for them, so a missing one can be added (HOS-4516).
 */
export function CyclePriceEditor({
    planVersionId,
    onClose
}: {
    readonly planVersionId: string;
    readonly onClose: () => void;
}) {
    const { t } = useTranslations();
    const tr = (key: string, values?: Record<string, string | number>) =>
        t(key as TranslationKey, values);
    const root = 'admin-billing.planCatalogEditor.cyclePrice.';
    const previewMutation = usePreviewCyclePrice();
    const setMutation = useSetCyclePrice();
    const writing = useRef(false);
    const id = useId();
    const [preview, setPreview] = useState<CyclePriceConfirmation | null>(null);
    const [confirmed, setConfirmed] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [conflict, setConflict] = useState(false);
    const { form, formProps, noticeProps, errors, isSubmitting, clearNotice } = useAppForm({
        schema: createCyclePriceFormSchema({ planVersionId }),
        defaultValues: { cycle: 'monthly', amount: '' },
        resetOnSuccess: false,
        onSave: async (body) => {
            setError(null);
            setConflict(false);
            setPreview(null);
            setConfirmed(false);
            setPreview(await previewMutation.mutateAsync(body));
        },
        onSaveError: ({ error: reason }) => {
            setConflict(isCyclePriceConflict(reason));
            return errorMessage(reason);
        }
    });
    const submitPrice = async () => {
        if (!preview || !confirmed || writing.current || setMutation.isPending) return;
        writing.current = true;
        setError(null);
        setConflict(false);
        try {
            await setMutation.mutateAsync({
                planVersionId,
                cycle: preview.cycle,
                amount: preview.newAmount,
                expectedPreviousAmount: preview.previousAmount
            });
            onClose();
        } catch (reason) {
            setError(errorMessage(reason));
            const stale =
                isCyclePriceConflict(reason) || (isApiError(reason) && reason.status === 409);
            setConflict(isCyclePriceConflict(reason));
            if (stale) {
                setPreview(null);
                setConfirmed(false);
            }
        } finally {
            writing.current = false;
        }
    };
    const errorMessage = (reason: unknown) => {
        const rejection = rejectionReason(reason);
        if (rejection === 'PLAN_VERSION_HAS_CUSTOMERS') return tr(`${root}errors.hasCustomers`);
        if (rejection === 'CYCLE_PRICE_CHANGED_SINCE_PREVIEW')
            return tr(`${root}errors.changedSincePreview`);
        if (isApiError(reason) && reason.status === 403) return tr(`${root}errors.forbidden`);
        return tr(`${root}errors.generic`);
    };

    return (
        <section
            className="space-y-3 rounded-md border p-4"
            data-testid="cycle-price-editor"
        >
            <h3 className="font-semibold">{tr(`${root}title`)}</h3>
            <form
                {...formProps}
                className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
                onSubmit={(event) => {
                    if (writing.current) {
                        event.preventDefault();
                        event.stopPropagation();
                        return;
                    }
                    void formProps.onSubmit(event);
                }}
            >
                <form.Field name="cycle">
                    {(field) => (
                        <label
                            htmlFor={`${id}-cycle`}
                            className="space-y-1 text-sm"
                        >
                            {tr(`${root}cycle`)}
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(props) => (
                                    <select
                                        {...props}
                                        id={`${id}-cycle`}
                                        disabled={setMutation.isPending}
                                        className="h-10 w-full rounded-md border bg-background px-3"
                                        value={field.state.value}
                                        onChange={(event) => {
                                            field.handleChange(
                                                event.target.value as typeof field.state.value
                                            );
                                            setPreview(null);
                                            setConfirmed(false);
                                            setError(null);
                                            setConflict(false);
                                            clearNotice();
                                        }}
                                    >
                                        {EDITABLE_CYCLES.map((cycle) => (
                                            <option
                                                key={cycle}
                                                value={cycle}
                                            >
                                                {tr(
                                                    `admin-billing.planCatalogEditor.cycles.${cycle}`
                                                )}
                                            </option>
                                        ))}
                                    </select>
                                )}
                            </FieldNotice>
                        </label>
                    )}
                </form.Field>
                <form.Field name="amount">
                    {(field) => (
                        <label
                            htmlFor={`${id}-amount`}
                            className="space-y-1 text-sm"
                        >
                            {tr(`${root}amount`)}
                            <FieldNotice
                                name={field.name}
                                errors={errors}
                            >
                                {(props) => (
                                    <input
                                        {...props}
                                        id={`${id}-amount`}
                                        disabled={setMutation.isPending}
                                        className="h-10 w-full rounded-md border bg-background px-3"
                                        type="number"
                                        min="1"
                                        step="1"
                                        inputMode="numeric"
                                        value={field.state.value}
                                        onChange={(event) => {
                                            field.handleChange(event.target.value);
                                            setPreview(null);
                                            setConfirmed(false);
                                            setError(null);
                                            setConflict(false);
                                            clearNotice();
                                        }}
                                    />
                                )}
                            </FieldNotice>
                        </label>
                    )}
                </form.Field>
                <div className="sm:col-span-3">
                    <SubmitNotice {...noticeProps} />
                </div>
                <Button
                    type="submit"
                    disabled={isSubmitting || previewMutation.isPending || setMutation.isPending}
                >
                    {tr(`${root}preview`)}
                </Button>
            </form>
            {error ? (
                <div
                    role="alert"
                    className="space-y-1"
                >
                    <p>{error}</p>
                </div>
            ) : null}
            {conflict ? (
                <a href={ADMIN_ROUTES.planMigration.list}>{tr(`${root}migrationLink`)}</a>
            ) : null}
            {preview ? (
                <div
                    className="space-y-3 rounded-md bg-muted p-3"
                    data-testid="cycle-price-preview"
                >
                    <p>
                        {tr(`${root}summary`, {
                            cycle: tr(`admin-billing.planCatalogEditor.cycles.${preview.cycle}`),
                            previous: formatAmount(preview.previousAmount),
                            next: formatAmount(preview.newAmount)
                        })}
                    </p>
                    <p>{tr(`${root}reach`)}</p>
                    <label className="flex items-start gap-2 text-sm">
                        <input
                            type="checkbox"
                            checked={confirmed}
                            onChange={(event) => setConfirmed(event.target.checked)}
                        />
                        {tr(`${root}explicitConfirmation`)}
                    </label>
                    <div className="flex gap-2">
                        <Button
                            type="button"
                            disabled={!confirmed || setMutation.isPending}
                            onClick={() => void submitPrice()}
                        >
                            {setMutation.isPending ? tr(`${root}saving`) : tr(`${root}confirm`)}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onClose}
                        >
                            {tr(`${root}cancel`)}
                        </Button>
                    </div>
                </div>
            ) : null}
        </section>
    );
}

function isCyclePriceConflict(error: unknown): boolean {
    return (
        rejectionReason(error) === 'PLAN_VERSION_HAS_CUSTOMERS' ||
        rejectionReason(error) === 'CYCLE_PRICE_CHANGED_SINCE_PREVIEW'
    );
}

function formatAmount(amount: number | null): string {
    return amount === null ? '—' : `${amount} centavos ARS`;
}
