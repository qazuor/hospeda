/**
 * @file PartnerForm.tsx
 * Partner create / edit form (SPEC-271).
 *
 * Uses TanStack Form with Zod validation at submit boundary.
 * All fields are Tailwind-styled; no CSS modules (admin convention).
 *
 * RO-RO props — inputs are plain values, outputs are via callbacks.
 */

import { adminCreatePartnerSchema, createPartnerSchema, LifecycleStatusEnum } from '@repo/schemas';
import * as React from 'react';
import { z } from 'zod';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Button } from '@/components/ui-wrapped/Button';
import { usePartnerTypeOptions } from '@/hooks/use-partner-types';
import { useTranslations } from '@/hooks/use-translations';
import { describeError, isApiContractError, isApiError } from '@/lib/errors';
import { hasFormChanges } from '@/lib/form-changes';
import { checkPayload, fieldErrorsText, SubmitNotice, useAppForm } from '@/lib/forms';
import { PartnerClaimEmailField } from './PartnerClaimEmailField';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type PartnerFormValues = z.infer<typeof createPartnerSchema>;
type PartnerFormSubmitValues = PartnerFormValues & { readonly claimEmail?: string };

/** Props accepted by {@link PartnerForm}. */
export interface PartnerFormProps {
    /** Initial field values: the existing entity when editing, omitted when creating. */
    readonly initialData?:
        | (Partial<Omit<PartnerFormValues, 'typeId'>> & {
              /** Nullable on rows the HOS-2336 release-N backfill has not reached. */
              readonly typeId?: string | null;
          })
        | null;
    /** Whether the form is in a pending/saving state. */
    readonly isSubmitting?: boolean;
    /** Label for the submit button. */
    readonly submitLabel?: string;
    /** Whether direct admin creation asks for an address for the claim notice. */
    readonly withClaimEmail?: boolean;
    /** Called when the user clicks Cancel. */
    readonly onCancel?: () => void;
    /** Called with the validated form values when the user submits. */
    readonly onSubmit: (values: PartnerFormSubmitValues) => Promise<void> | void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Converts a raw string to a URL-safe slug (lowercase, hyphens).
 */
function slugify(value: string): string {
    return value
        .normalize('NFD')
        .replace(/[^\w\s-]/g, '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-');
}

/**
 * Extracts the conflicting field name from a 409 `ALREADY_EXISTS` API error
 * message (HOS-1061), e.g. `"A partner with this slug already exists"` → `"slug"`.
 *
 * Matches the message shape built by `resolveUniqueViolationMessage` in
 * `apps/api/src/utils/constraint-violation.ts` (moved there from
 * `response-helpers.ts` by HOS-1174). This regex and that function are the only
 * thing tying the admin form to the API's conflict copy, and no guard enforces
 * the pair — a change on either side MUST update the other.
 *
 * Deliberately narrow. Since HOS-1174 the API emits this shape ONLY when it
 * derived the column with confidence; a constraint whose name does not follow
 * `<table>_<column>_unique` gets a generic conflict message instead, precisely
 * so this regex does NOT match and no field is highlighted. Highlighting the
 * wrong control is worse than highlighting none:
 * `uq_accommodation_media_single_featured` used to yield "…with this featured
 * already exists", which would have pointed the operator at a field that does
 * not exist on the form.
 *
 * Returns `null` when the message doesn't match — the caller falls back to a
 * form-wide error only, still visible via `role="alert"`.
 *
 * @param message - The `ApiError#message` from a failed save.
 */
function extractConflictField(message: string): string | null {
    const match = message.match(/with this (\w+) already exists/i);
    return match?.[1] ?? null;
}

// ---------------------------------------------------------------------------
// Small field wrapper
// ---------------------------------------------------------------------------

interface FieldWrapperProps {
    readonly label: string;
    readonly htmlFor?: string;
    readonly required?: boolean;
    readonly error?: string;
    readonly children: React.ReactNode;
}

/** The subset of a TanStack Form field's meta this file reads. */
interface FieldMetaLike {
    readonly isTouched: boolean;
    readonly errors: readonly unknown[];
}

/**
 * Field error copy from the field's own state, for an error that did not come
 * through the save notice.
 *
 * @param meta - The field's `state.meta`.
 * @returns The joined error copy, or `undefined` when there is nothing to show.
 */
function fieldError(meta: FieldMetaLike): string | undefined {
    if (!meta.isTouched) return undefined;
    return fieldErrorsText({ errors: meta.errors });
}

/** The attributes tying a control to its inline message. */
function invalidProps({ id, error }: { readonly id: string; readonly error?: string }) {
    return {
        'aria-invalid': Boolean(error),
        'aria-describedby': error ? `${id}-error` : undefined
    };
}

/** Required-field checks with the form's own copy, then the request schema. */
function partnerFormSchema({
    withClaimEmail,
    t
}: {
    readonly withClaimEmail: boolean;
    readonly t: (key: string, params?: Record<string, unknown>) => string;
}) {
    const schema = withClaimEmail ? adminCreatePartnerSchema : createPartnerSchema;
    return z
        .custom<PartnerFormSubmitValues>()
        .superRefine((value, ctx) => {
            const required = [
                ['name', value.name?.trim(), 'El nombre es requerido'],
                ['slug', value.slug?.trim(), 'El slug es requerido'],
                ['typeId', value.typeId, 'El tipo es requerido'],
                ...(withClaimEmail
                    ? [
                          [
                              'claimEmail',
                              value.claimEmail?.trim(),
                              'El correo para el aviso de reclamo es requerido'
                          ]
                      ]
                    : [])
            ] as const;
            for (const [path, filled, message] of required) {
                if (!filled) {
                    ctx.addIssue({ code: 'custom', path: [path as string], message, input: value });
                }
            }
            checkPayload({ schema, t })(value, ctx);
        })
        .pipe(schema as z.ZodType<PartnerFormSubmitValues, PartnerFormSubmitValues>);
}

function FieldWrapper({ label, htmlFor, required, error, children }: FieldWrapperProps) {
    return (
        <div className="space-y-1">
            <label
                htmlFor={htmlFor}
                className="block font-medium text-foreground text-sm"
            >
                {label}
                {required && (
                    <span
                        aria-hidden="true"
                        className="ml-1 text-destructive"
                    >
                        *
                    </span>
                )}
            </label>
            {children}
            {error && (
                <p
                    id={`${htmlFor}-error`}
                    className="text-destructive text-xs"
                >
                    {error}
                </p>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Partner create / edit form.
 *
 * Validated at submit by `useAppForm`.
 *
 * @param props - {@link PartnerFormProps}
 */
export function PartnerForm({
    initialData,
    isSubmitting = false,
    submitLabel = 'Guardar',
    withClaimEmail = false,
    onCancel,
    onSubmit
}: PartnerFormProps) {
    const { t } = useTranslations();
    // HOS-1061: a 409 ALREADY_EXISTS rejection from `onSubmit` (e.g. a slug
    // already used by another partner) names its conflicting field here so
    // the field itself gets marked, on top of the `globalError` alert below.
    // Before this fix a rejected `onSubmit` had NO handler at all: the
    // promise rejection went uncaught, nothing rendered, and the operator was
    // left believing the save had succeeded while their edit was discarded.
    const [conflictField, setConflictField] = React.useState<{
        readonly field: string;
        readonly message: string;
    } | null>(null);

    // HOS-2336 AC-4.1: ACTIVE catalog types plus the partner's current type,
    // even when inactive, so saving other fields never forces a type change.
    const typeOptions = usePartnerTypeOptions({ currentTypeId: initialData?.typeId });

    const defaultValues: PartnerFormSubmitValues = {
        name: initialData?.name ?? '',
        slug: initialData?.slug ?? '',
        typeId: initialData?.typeId ?? '',
        logoUrl: initialData?.logoUrl ?? null,
        websiteUrl: initialData?.websiteUrl ?? null,
        description: initialData?.description ?? null,
        lifecycleState: initialData?.lifecycleState ?? LifecycleStatusEnum.ACTIVE,
        ...(withClaimEmail ? { claimEmail: '' } : {})
    };
    const {
        form,
        formProps,
        noticeProps,
        errors,
        isSubmitting: saving
    } = useAppForm({
        schema: partnerFormSchema({
            withClaimEmail,
            t: t as (key: string, params?: Record<string, unknown>) => string
        }),
        defaultValues,
        resetOnSuccess: false,
        onSave: async (values) => {
            setConflictField(null);
            await onSubmit(values);
        },
        // HOS-1061: a rejected save keeps its message, and a 409 also marks its field.
        onSaveError: ({ error }) => {
            if (isApiContractError(error)) return undefined;
            if (isApiError(error) && error.status === 409) {
                const field = extractConflictField(error.message);
                if (field) {
                    const message = t('admin-pages.partnerForm.conflict');
                    setConflictField({ field, message });
                    return message;
                }
            }
            return describeError({
                error,
                t,
                fallback: 'No pudimos guardar los cambios. Intentá de nuevo.'
            });
        }
    });
    const busy = isSubmitting || saving;

    /** The message of one control: the server conflict, the notice, then its own state. */
    const errorOf = (name: string, meta: FieldMetaLike) =>
        (conflictField?.field === name ? conflictField.message : undefined) ??
        errors[name] ??
        fieldError(meta);

    const INPUT_CLASS =
        'w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

    return (
        <form
            {...formProps}
            aria-label="Formulario de aliado"
        >
            <UnsavedChangesGuard
                isDirty={() => hasFormChanges({ form })}
                isSaving={() => form.state.isSubmitting || isSubmitting}
            />
            <div className="space-y-6">
                {/* ---- Identity ---- */}
                <section aria-labelledby="partner-identity-heading">
                    <h3
                        id="partner-identity-heading"
                        className="mb-4 font-semibold text-muted-foreground text-sm uppercase tracking-wide"
                    >
                        Datos principales
                    </h3>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        {/* Name */}
                        <form.Field name="name">
                            {(field) => (
                                <FieldWrapper
                                    label="Nombre"
                                    htmlFor={field.name}
                                    required
                                    error={errorOf(field.name, field.state.meta)}
                                >
                                    <input
                                        id={field.name}
                                        name={field.name}
                                        {...invalidProps({
                                            id: field.name,
                                            error: errorOf(field.name, field.state.meta)
                                        })}
                                        value={(field.state.value as string) ?? ''}
                                        onBlur={field.handleBlur}
                                        onChange={(e) => {
                                            field.handleChange(e.target.value);
                                            // Auto-fill slug when slug is still empty
                                            const slugField = form.getFieldValue('slug');
                                            if (!slugField || slugField === '') {
                                                form.setFieldValue('slug', slugify(e.target.value));
                                            }
                                        }}
                                        placeholder="Ej: Municipalidad de Concepción"
                                        className={INPUT_CLASS}
                                        disabled={busy}
                                        aria-required="true"
                                    />
                                </FieldWrapper>
                            )}
                        </form.Field>

                        {/* Slug */}
                        <form.Field name="slug">
                            {(field) => (
                                <FieldWrapper
                                    label="Slug"
                                    htmlFor={field.name}
                                    required
                                    error={errorOf(field.name, field.state.meta)}
                                >
                                    <input
                                        id={field.name}
                                        name={field.name}
                                        {...invalidProps({
                                            id: field.name,
                                            error: errorOf(field.name, field.state.meta)
                                        })}
                                        value={(field.state.value as string) ?? ''}
                                        onBlur={field.handleBlur}
                                        onChange={(e) => {
                                            field.handleChange(e.target.value);
                                            // Clear a server-reported conflict as soon as the
                                            // operator edits the field again (HOS-1061) — it
                                            // is stale the moment the value changes.
                                            if (conflictField?.field === 'slug') {
                                                setConflictField(null);
                                            }
                                        }}
                                        placeholder="ej: municipalidad-cdu"
                                        className={INPUT_CLASS}
                                        disabled={busy}
                                        aria-required="true"
                                    />
                                </FieldWrapper>
                            )}
                        </form.Field>

                        {/* Type */}
                        <form.Field name="typeId">
                            {(field) => (
                                <FieldWrapper
                                    label="Tipo"
                                    htmlFor={field.name}
                                    required
                                    error={errorOf(field.name, field.state.meta)}
                                >
                                    <select
                                        id={field.name}
                                        name={field.name}
                                        {...invalidProps({
                                            id: field.name,
                                            error: errorOf(field.name, field.state.meta)
                                        })}
                                        value={(field.state.value as string) ?? ''}
                                        onBlur={field.handleBlur}
                                        onChange={(e) => field.handleChange(e.target.value)}
                                        className={INPUT_CLASS}
                                        disabled={busy || typeOptions.isLoading}
                                        aria-required="true"
                                        data-testid="partner-type-select"
                                    >
                                        <option value="">Seleccioná el tipo…</option>
                                        {typeOptions.options.map((opt) => (
                                            <option
                                                key={opt.value}
                                                value={opt.value}
                                            >
                                                {opt.inactive
                                                    ? `${opt.label} (inactiva)`
                                                    : opt.label}
                                            </option>
                                        ))}
                                    </select>
                                </FieldWrapper>
                            )}
                        </form.Field>
                    </div>
                    {withClaimEmail && (
                        <form.Field name="claimEmail">
                            {(field) => (
                                <PartnerClaimEmailField
                                    value={field.state.value ?? ''}
                                    onBlur={field.handleBlur}
                                    onChange={field.handleChange}
                                    error={errorOf(field.name, field.state.meta)}
                                    disabled={busy}
                                />
                            )}
                        </form.Field>
                    )}
                </section>

                {/* ---- URLs ---- */}
                <section aria-labelledby="partner-urls-heading">
                    <h3
                        id="partner-urls-heading"
                        className="mb-4 font-semibold text-muted-foreground text-sm uppercase tracking-wide"
                    >
                        Presencia online
                    </h3>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        {/* Logo URL */}
                        <form.Field name="logoUrl">
                            {(field) => (
                                <FieldWrapper
                                    label="URL del logo"
                                    htmlFor={field.name}
                                    error={errorOf(field.name, field.state.meta)}
                                >
                                    <input
                                        id={field.name}
                                        name={field.name}
                                        {...invalidProps({
                                            id: field.name,
                                            error: errorOf(field.name, field.state.meta)
                                        })}
                                        type="url"
                                        value={(field.state.value as string) ?? ''}
                                        onBlur={field.handleBlur}
                                        onChange={(e) => field.handleChange(e.target.value || null)}
                                        placeholder="https://ejemplo.com/logo.png"
                                        className={INPUT_CLASS}
                                        disabled={busy}
                                    />
                                </FieldWrapper>
                            )}
                        </form.Field>

                        {/* Website URL */}
                        <form.Field name="websiteUrl">
                            {(field) => (
                                <FieldWrapper
                                    label="Sitio web"
                                    htmlFor={field.name}
                                    error={errorOf(field.name, field.state.meta)}
                                >
                                    <input
                                        id={field.name}
                                        name={field.name}
                                        {...invalidProps({
                                            id: field.name,
                                            error: errorOf(field.name, field.state.meta)
                                        })}
                                        type="url"
                                        value={(field.state.value as string) ?? ''}
                                        onBlur={field.handleBlur}
                                        onChange={(e) => field.handleChange(e.target.value || null)}
                                        placeholder="https://ejemplo.com"
                                        className={INPUT_CLASS}
                                        disabled={busy}
                                    />
                                </FieldWrapper>
                            )}
                        </form.Field>
                    </div>
                </section>

                {/* ---- Description ---- */}
                <section aria-labelledby="partner-desc-heading">
                    <h3
                        id="partner-desc-heading"
                        className="mb-4 font-semibold text-muted-foreground text-sm uppercase tracking-wide"
                    >
                        Descripción
                    </h3>
                    <form.Field name="description">
                        {(field) => (
                            <FieldWrapper
                                label="Descripción"
                                htmlFor={field.name}
                                error={errorOf(field.name, field.state.meta)}
                            >
                                <textarea
                                    id={field.name}
                                    name={field.name}
                                    {...invalidProps({
                                        id: field.name,
                                        error: errorOf(field.name, field.state.meta)
                                    })}
                                    value={(field.state.value as string) ?? ''}
                                    onBlur={field.handleBlur}
                                    onChange={(e) => field.handleChange(e.target.value || null)}
                                    placeholder="Descripción del aliado (opcional, máx. 5000 caracteres)"
                                    rows={4}
                                    className={INPUT_CLASS}
                                    disabled={busy}
                                />
                            </FieldWrapper>
                        )}
                    </form.Field>
                </section>

                <SubmitNotice {...noticeProps} />

                {/* ---- Actions ---- */}
                <div className="flex justify-end gap-3">
                    {onCancel && (
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onCancel}
                            disabled={busy}
                        >
                            Cancelar
                        </Button>
                    )}
                    <Button
                        type="submit"
                        disabled={busy}
                    >
                        {busy ? 'Guardando…' : submitLabel}
                    </Button>
                </div>
            </div>
        </form>
    );
}
