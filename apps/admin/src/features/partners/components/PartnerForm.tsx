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
import { useForm } from '@tanstack/react-form';
import * as React from 'react';
import type { z } from 'zod';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Button } from '@/components/ui-wrapped/Button';
import { usePartnerTypeOptions } from '@/hooks/use-partner-types';
import { isApiError } from '@/lib/errors';
import { PartnerClaimEmailField } from './PartnerClaimEmailField';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type PartnerFormValues = z.infer<typeof createPartnerSchema>;
type PartnerFormSubmitValues = PartnerFormValues & { readonly claimEmail?: string };

/** Props accepted by {@link PartnerForm}. */
export interface PartnerFormProps {
    /**
     * Initial field values.  Pass the existing entity when editing;
     * omit (or pass `undefined`) when creating.
     */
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
// Option lists
// ---------------------------------------------------------------------------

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
 * Field error copy, or `undefined` when the field has nothing to say yet.
 *
 * Gated on `isTouched` **or a submit having been attempted** — never on
 * `isTouched` alone. `form.handleSubmit()` runs every field validator and, when
 * one refuses, resolves normally WITHOUT invoking the submit handler: no throw,
 * no request, no rejection to catch. Gating the message on touch alone meant a
 * field the operator never opened could veto the save while displaying nothing
 * at all, which is exactly how H-161 stayed invisible through four save
 * attempts across three input methods.
 *
 * @param meta - The field's `state.meta`.
 * @param submitAttempted - Whether the operator has pressed save at least once.
 * @returns The joined error copy, or `undefined` when there is nothing to show.
 */
function fieldError(meta: FieldMetaLike, submitAttempted: boolean): string | undefined {
    if (!meta.isTouched && !submitAttempted) return undefined;
    const text = meta.errors.filter(Boolean).join(', ');
    return text.length > 0 ? text : undefined;
}

function FieldWrapper({ label, htmlFor, required, error, children }: FieldWrapperProps) {
    return (
        <div className="space-y-1">
            <label
                htmlFor={htmlFor}
                className="block font-medium text-foreground text-sm"
            >
                {label}
                {required && <span className="ml-1 text-destructive">*</span>}
            </label>
            {children}
            {error && <p className="text-destructive text-xs">{error}</p>}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Partner create / edit form.
 *
 * Validates at submit via `createPartnerSchema.safeParse`.
 * Field-level errors are surfaced after a failed submit attempt.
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
    const [globalError, setGlobalError] = React.useState<string | null>(null);
    // Whether save has been pressed at least once — the gate that lets field
    // errors surface for fields the operator never touched (see `fieldError`).
    const [submitAttempted, setSubmitAttempted] = React.useState(false);
    // Set by the submit handler itself, so the wrapper below can tell "the save
    // ran" from "the save was vetoed". Nothing else distinguishes the two:
    // `form.handleSubmit()` resolves the same way either way.
    const submitHandlerRan = React.useRef(false);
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

    const form = useForm<PartnerFormSubmitValues>({
        defaultValues: {
            name: initialData?.name ?? '',
            slug: initialData?.slug ?? '',
            typeId: initialData?.typeId ?? '',
            logoUrl: initialData?.logoUrl ?? null,
            websiteUrl: initialData?.websiteUrl ?? null,
            description: initialData?.description ?? null,
            lifecycleState: initialData?.lifecycleState ?? LifecycleStatusEnum.ACTIVE,
            ...(withClaimEmail ? { claimEmail: '' } : {})
        } as PartnerFormSubmitValues,
        onSubmit: async ({ value }) => {
            submitHandlerRan.current = true;
            setGlobalError(null);
            setConflictField(null);
            const result = withClaimEmail
                ? adminCreatePartnerSchema.safeParse(value)
                : createPartnerSchema.safeParse(value);
            if (!result.success) {
                const firstIssue = result.error.issues[0];
                setGlobalError(firstIssue?.message ?? 'Datos inválidos. Revisá el formulario.');
                return;
            }

            // HOS-1061: `onSubmit` (the caller's mutation) rejects on any API
            // failure — including a 409 slug conflict, previously uncaught
            // here. An uncaught rejection left the operator with no error, no
            // marked field, and their stale input still on screen: the worst
            // failure mode, because it reads exactly like a successful save.
            try {
                await onSubmit(result.data);
            } catch (error) {
                if (isApiError(error) && error.status === 409) {
                    const field = extractConflictField(error.message);
                    if (field) setConflictField({ field, message: error.message });
                    setGlobalError(error.message);
                    return;
                }

                const message =
                    error instanceof Error
                        ? error.message
                        : 'No pudimos guardar los cambios. Intentá de nuevo.';
                setGlobalError(message);
            }
        }
    });

    const INPUT_CLASS =
        'w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

    return (
        <form
            onSubmit={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                setGlobalError(null);
                setSubmitAttempted(true);
                submitHandlerRan.current = false;

                await form.handleSubmit();

                // A field validator that refuses aborts the submit INSIDE
                // `handleSubmit`, which then resolves normally — no throw, no
                // rejected promise, no request. Without this line the operator
                // presses save and gets absolutely nothing back: not a success,
                // not a failure. That silence is H-161, and it is worse than a
                // loud refusal because it reads as "saved".
                if (!submitHandlerRan.current) {
                    setGlobalError(
                        'No pudimos guardar: revisá los campos marcados y volvé a intentar.'
                    );
                }
            }}
            aria-label="Formulario de partner"
            noValidate
        >
            <UnsavedChangesGuard
                isDirty={() => form.state.isDirty}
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
                        <form.Field
                            name="name"
                            validators={{
                                onChange: ({ value }) =>
                                    !value || value.trim().length < 1
                                        ? 'El nombre es requerido'
                                        : undefined
                            }}
                        >
                            {(field) => (
                                <FieldWrapper
                                    label="Nombre"
                                    htmlFor={field.name}
                                    required
                                    error={fieldError(field.state.meta, submitAttempted)}
                                >
                                    <input
                                        id={field.name}
                                        name={field.name}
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
                                        disabled={isSubmitting}
                                        aria-required="true"
                                    />
                                </FieldWrapper>
                            )}
                        </form.Field>

                        {/* Slug */}
                        <form.Field
                            name="slug"
                            validators={{
                                onChange: ({ value }) =>
                                    !value || value.trim().length < 1
                                        ? 'El slug es requerido'
                                        : undefined
                            }}
                        >
                            {(field) => (
                                <FieldWrapper
                                    label="Slug"
                                    htmlFor={field.name}
                                    required
                                    error={
                                        conflictField?.field === 'slug'
                                            ? conflictField.message
                                            : fieldError(field.state.meta, submitAttempted)
                                    }
                                >
                                    <input
                                        id={field.name}
                                        name={field.name}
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
                                        disabled={isSubmitting}
                                        aria-required="true"
                                    />
                                </FieldWrapper>
                            )}
                        </form.Field>

                        {/* Type */}
                        <form.Field
                            name="typeId"
                            validators={{
                                onChange: ({ value }) =>
                                    value ? undefined : 'El tipo es requerido'
                            }}
                        >
                            {(field) => (
                                <FieldWrapper
                                    label="Tipo"
                                    htmlFor={field.name}
                                    required
                                    error={fieldError(field.state.meta, submitAttempted)}
                                >
                                    <select
                                        id={field.name}
                                        name={field.name}
                                        value={(field.state.value as string) ?? ''}
                                        onBlur={field.handleBlur}
                                        onChange={(e) => field.handleChange(e.target.value)}
                                        className={INPUT_CLASS}
                                        disabled={isSubmitting || typeOptions.isLoading}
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
                        <form.Field
                            name="claimEmail"
                            validators={{
                                onChange: ({ value }) =>
                                    !value || !value.trim()
                                        ? 'El correo para el aviso de reclamo es requerido'
                                        : undefined
                            }}
                        >
                            {(field) => (
                                <PartnerClaimEmailField
                                    value={field.state.value ?? ''}
                                    onBlur={field.handleBlur}
                                    onChange={field.handleChange}
                                    error={fieldError(field.state.meta, submitAttempted)}
                                    disabled={isSubmitting}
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
                                    label="Logo URL"
                                    htmlFor={field.name}
                                    error={fieldError(field.state.meta, submitAttempted)}
                                >
                                    <input
                                        id={field.name}
                                        name={field.name}
                                        type="url"
                                        value={(field.state.value as string) ?? ''}
                                        onBlur={field.handleBlur}
                                        onChange={(e) => field.handleChange(e.target.value || null)}
                                        placeholder="https://ejemplo.com/logo.png"
                                        className={INPUT_CLASS}
                                        disabled={isSubmitting}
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
                                    error={fieldError(field.state.meta, submitAttempted)}
                                >
                                    <input
                                        id={field.name}
                                        name={field.name}
                                        type="url"
                                        value={(field.state.value as string) ?? ''}
                                        onBlur={field.handleBlur}
                                        onChange={(e) => field.handleChange(e.target.value || null)}
                                        placeholder="https://ejemplo.com"
                                        className={INPUT_CLASS}
                                        disabled={isSubmitting}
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
                                error={fieldError(field.state.meta, submitAttempted)}
                            >
                                <textarea
                                    id={field.name}
                                    name={field.name}
                                    value={(field.state.value as string) ?? ''}
                                    onBlur={field.handleBlur}
                                    onChange={(e) => field.handleChange(e.target.value || null)}
                                    placeholder="Descripción del partner (opcional, máx. 5000 caracteres)"
                                    rows={4}
                                    className={INPUT_CLASS}
                                    disabled={isSubmitting}
                                />
                            </FieldWrapper>
                        )}
                    </form.Field>
                </section>

                {/* ---- Global error ---- */}
                {globalError && (
                    <p
                        role="alert"
                        className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-destructive text-sm"
                    >
                        {globalError}
                    </p>
                )}

                {/* ---- Actions ---- */}
                <div className="flex justify-end gap-3">
                    {onCancel && (
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onCancel}
                            disabled={isSubmitting}
                        >
                            Cancelar
                        </Button>
                    )}
                    <Button
                        type="submit"
                        disabled={isSubmitting}
                    >
                        {isSubmitting ? 'Guardando…' : submitLabel}
                    </Button>
                </div>
            </div>
        </form>
    );
}
