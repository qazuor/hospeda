import type { TranslationKey } from '@repo/i18n';
import type { VerticalEnum } from '@repo/schemas';
import { CreatePlanRequestSchema, PLAN_ROLES } from '@repo/schemas';
import { useId } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError, translateRefusalReason } from '@/lib/errors';
import { hasFormChanges } from '@/lib/form-changes';
import { FieldNotice, SubmitNotice, useAppForm } from '@/lib/forms';
import { useCreatePlan } from '../hooks/usePlanCatalog';

type CreatePlanValues = {
    slug: string;
    name: string;
    description: string;
    pricingOrder: string;
    role: (typeof PLAN_ROLES)[number] | '';
};

const EMPTY_PLAN: CreatePlanValues = {
    slug: '',
    name: '',
    description: '',
    pricingOrder: '',
    role: ''
};

function createPlanSchema({ vertical }: { readonly vertical: VerticalEnum }) {
    return z
        .object({
            slug: z.string(),
            name: z.string(),
            description: z.string(),
            pricingOrder: z.string(),
            role: z.union([z.enum(PLAN_ROLES), z.literal('')])
        })
        .transform(
            (value): z.input<typeof CreatePlanRequestSchema> => ({
                vertical,
                slug: value.slug.trim(),
                name: value.name.trim(),
                ...(value.description.trim() ? { description: value.description.trim() } : {}),
                ...(value.pricingOrder.trim() ? { pricingOrder: Number(value.pricingOrder) } : {}),
                ...(value.role ? { role: value.role } : {})
            })
        )
        .pipe(CreatePlanRequestSchema);
}

/** Creates a plan in the currently selected vertical. */
export function CreatePlanDialog({
    open,
    vertical,
    onOpenChange,
    onCreated
}: {
    readonly open: boolean;
    readonly vertical: VerticalEnum;
    readonly onOpenChange: (open: boolean) => void;
    readonly onCreated: () => void;
}) {
    const { t } = useTranslations();
    const tr = (key: string, values?: Record<string, string | number>) =>
        t(key as TranslationKey, values);
    const root = 'admin-billing.planCatalogEditor.';
    const create = useCreatePlan();
    const roleId = useId();
    const { form, formProps, noticeProps, errors, isSubmitting, clearNotice } = useAppForm({
        schema: createPlanSchema({ vertical }),
        defaultValues: EMPTY_PLAN,
        onSave: async (body) => {
            await create.mutateAsync(body);
            onCreated();
            onOpenChange(false);
        },
        onSaveError: ({ error }): string => {
            if (isApiError(error) && error.status === 403) return tr(`${root}errors.forbidden`);
            return translateRefusalReason({
                error: error,
                t,
                fallback: tr(
                    !isApiError(error) || error.status !== 409
                        ? `${root}errors.generic`
                        : // A vertical has one plan per role, and the API does not say which one clashed.
                          form.state.values.role
                          ? `${root}errors.slugOrRoleTaken`
                          : `${root}errors.slugTaken`
                )
            });
        }
    });
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => hasFormChanges({ form }),
        isPending: isSubmitting || create.isPending,
        onOpenChange: (next) => {
            if (!next) {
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
            <DialogContent className="max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{tr(`${root}createPlan.title`)}</DialogTitle>
                    <DialogDescription>{tr(`${root}intro`)}</DialogDescription>
                </DialogHeader>
                <form
                    className="space-y-4"
                    {...formProps}
                >
                    <FormInput
                        form={form}
                        errors={errors}
                        name="slug"
                        label={tr(`${root}createPlan.slug`)}
                    />
                    <FormInput
                        form={form}
                        errors={errors}
                        name="name"
                        label={tr(`${root}createPlan.name`)}
                    />
                    <FormInput
                        form={form}
                        errors={errors}
                        name="description"
                        label={tr(`${root}createPlan.description`)}
                    />
                    <FormInput
                        form={form}
                        errors={errors}
                        name="pricingOrder"
                        label={tr(`${root}createPlan.pricingOrder`)}
                        type="number"
                    />
                    <form.Field name="role">
                        {(field) => (
                            <label
                                htmlFor={roleId}
                                className="block space-y-1 text-sm"
                            >
                                {tr(`${root}createPlan.role`)}
                                <FieldNotice
                                    name={field.name}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <select
                                            {...props}
                                            id={roleId}
                                            className="h-10 w-full rounded-md border bg-background px-3"
                                            value={field.state.value}
                                            onChange={(event) =>
                                                field.handleChange(
                                                    event.target.value as typeof field.state.value
                                                )
                                            }
                                        >
                                            <option value="" />
                                            {PLAN_ROLES.map((role) => (
                                                <option
                                                    key={role}
                                                    value={role}
                                                >
                                                    {tr(`${root}roles.${role}`)}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </FieldNotice>
                            </label>
                        )}
                    </form.Field>
                    <SubmitNotice {...noticeProps} />
                    <DialogFooter>
                        <Button
                            type="submit"
                            disabled={isSubmitting || create.isPending}
                        >
                            {tr(`${root}createPlan.submit`)}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}

function FormInput({
    form,
    errors,
    name,
    label,
    type = 'text'
}: {
    readonly form: ReturnType<
        typeof useAppForm<
            z.input<ReturnType<typeof createPlanSchema>>,
            z.output<ReturnType<typeof createPlanSchema>>
        >
    >['form'];
    readonly errors: Readonly<Record<string, string>>;
    readonly name: keyof CreatePlanValues;
    readonly label: string;
    readonly type?: string;
}) {
    return (
        <form.Field name={name}>
            {(field) => (
                <div className="space-y-1 text-sm">
                    <label htmlFor={`create-plan-${String(name)}`}>{label}</label>
                    <FieldNotice
                        name={field.name}
                        errors={errors}
                    >
                        {(props) => (
                            <Input
                                {...props}
                                id={`create-plan-${String(name)}`}
                                type={type}
                                value={field.state.value}
                                onChange={(event) =>
                                    field.handleChange(
                                        event.target.value as typeof field.state.value
                                    )
                                }
                            />
                        )}
                    </FieldNotice>
                </div>
            )}
        </form.Field>
    );
}
