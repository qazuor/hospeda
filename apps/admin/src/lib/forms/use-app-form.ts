import { resolveValidationMessage, type TranslationKey } from '@repo/i18n';
import { createFormHook, createFormHookContexts, useSelector } from '@tanstack/react-form';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { ZodType } from 'zod';
import { useTranslations } from '@/hooks/use-translations';
import {
    contractErrorMessage,
    isApiContractError,
    isApiError,
    parseApiValidationErrors,
    translateRefusalReason
} from '@/lib/errors';
import { fieldErrorText } from './field-error-text';
import { badInputControls, focusFirstInvalid } from './focus-first-invalid';
import { isShowableProse } from './is-showable-prose';

const contexts = createFormHookContexts();
const formHook = createFormHook({
    fieldContext: contexts.fieldContext,
    formContext: contexts.formContext,
    fieldComponents: {},
    formComponents: {}
});

/** Compose typed sections of a form created by {@link useAppForm}. */
export const withForm = formHook.withForm;

/** Customize a save refusal; return undefined to use the default handling. */
export type OnAppFormSaveError = (input: { readonly error: unknown }) => string | undefined;

interface BlockedSubmission {
    readonly errors?: Record<string, string>;
    readonly message?: string;
    /** Control to focus when the DOM order of `aria-invalid` is not enough. */
    readonly focus?: HTMLElement;
}

const EMPTY_ERRORS: Readonly<Record<string, string>> = {};

/** Keys the errors by control. Several errors of one control are all kept, without repeats. */
function errorsByControl({
    errors,
    controlOf
}: {
    readonly errors: Readonly<Record<string, string>>;
    readonly controlOf: (path: string) => string;
}): Record<string, string> {
    const texts = new Map<string, Set<string>>();
    for (const [path, text] of Object.entries(errors)) {
        const control = controlOf(path);
        texts.set(control, (texts.get(control) ?? new Set()).add(text));
    }
    return Object.fromEntries(
        [...texts].map(([control, all]) => [
            control,
            all.size > 1 ? [...all].map((text) => text.replace(/\.$/, '')).join('. ') : [...all][0]
        ])
    );
}

/**
 * Submit a non-entity form through its schema and report a blocked save in one place.
 * Spread `formProps` on the native form and render `SubmitNotice` with `noticeProps`.
 * Controls use their field path as `name` and read `errors[field.name]` for their
 * inline message and invalid state. Save errors never reset the draft.
 *
 * A schema message is a translation key, or literal prose that is shown as written.
 * A half-typed number or date (`validity.badInput`) blocks the save: the browser
 * reports its value as empty, which a schema would take as "not filled in".
 */
export function useAppForm<Input extends object, Output>({
    schema,
    defaultValues,
    onSave,
    onSaveError,
    resetOnSuccess = true,
    fieldPath = (path) => path
}: {
    readonly schema: ZodType<Output, Input>;
    readonly defaultValues: NoInfer<Input>;
    readonly onSave: (values: Output) => Promise<void> | void;
    readonly onSaveError?: OnAppFormSaveError;
    readonly resetOnSuccess?: boolean;
    readonly fieldPath?: (path: string, values: NoInfer<Input>) => string;
}) {
    const { t } = useTranslations();
    const translate = (key: string, params?: Record<string, unknown>) => {
        // A key can point at a namespace of the catalog, which is not a text.
        const value: unknown = t(key as TranslationKey, params);
        return typeof value === 'string' ? value : key;
    };
    const invalidValue = t('admin-entities.formErrors.invalidValue');
    const translateIssue = (key: string) => {
        const message = resolveValidationMessage({ key, t: translate });
        if (message !== key) return message;
        return isShowableProse({ text: key }) ? key : invalidValue;
    };
    const ref = useRef<HTMLFormElement>(null);
    const submitting = useRef(false);
    const [blocked, setBlocked] = useState<BlockedSubmission | null>(null);
    const form = formHook.useAppForm({
        defaultValues,
        validators: { onSubmit: schema },
        onSubmitInvalid: ({ formApi }) => {
            const { fields, form: formErrors } = formApi.getAllErrors();
            const errors = new Map<string, string>();
            for (const [path, { errors: issues }] of Object.entries<{ errors: unknown }>(fields)) {
                const key = fieldErrorText({ errors: issues });
                if (key)
                    errors.set(
                        fieldPath(path || '_form', formApi.state.values),
                        translateIssue(key)
                    );
            }
            const formKey = fieldErrorText({ errors: formErrors.errors });
            if (formKey) {
                errors.set('_form', translateIssue(formKey));
            }
            setBlocked({ errors: Object.fromEntries(errors) });
        },
        onSubmit: async ({ value }) => {
            // Standard Schema validates but TanStack supplies the original input here.
            await onSave(schema.parse(value));
        }
    });
    const isSubmitting = useSelector(form.store, (state) => state.isSubmitting);
    // One object per blocked submission, so each attempt focuses again.
    const invalid = blocked?.errors ? blocked : undefined;

    const focused = useRef(invalid);

    // Runs on every render: a dialog can keep its controls disabled for one render more than
    // the save, and a disabled control takes no focus.
    useEffect(() => {
        if (invalid === focused.current) return;
        if (!invalid) focused.current = undefined;
        else if (invalid.focus) {
            invalid.focus.focus();
            focused.current = invalid;
        } else if (focusFirstInvalid({ form: ref.current })) focused.current = invalid;
    });

    // Only these two members are used, so a button outside the form flow can submit too.
    async function handleSubmit(event: Pick<FormEvent, 'preventDefault' | 'stopPropagation'>) {
        event.preventDefault();
        event.stopPropagation();
        if (submitting.current || form.state.isSubmitting) return;
        const halfTyped = badInputControls({ form: ref.current });
        if (halfTyped.length > 0) {
            setBlocked({
                errors: Object.fromEntries(
                    halfTyped.map((control) => [control.name || '_form', invalidValue])
                ),
                focus: halfTyped[0]
            });
            return;
        }
        submitting.current = true;
        setBlocked(null);
        try {
            // Transforms can report issues on paths not registered as Fields. Revalidate
            // those before TanStack checks existing field errors on a retry.
            if (form.state.submissionAttempts > 0 && !form.state.isValid) {
                await form.validate('submit');
            }
            await form.handleSubmit();
            if (resetOnSuccess && form.state.isSubmitSuccessful) form.reset();
        } catch (error) {
            const customMessage = onSaveError?.({ error });
            const errors = isApiError(error)
                ? parseApiValidationErrors({
                      error: error.body,
                      t: translate,
                      untranslatedMessage: invalidValue
                  })
                : {};
            setBlocked(
                Object.keys(errors).length > 0
                    ? {
                          errors: errorsByControl({
                              errors,
                              controlOf: (path) => fieldPath(path, form.state.values)
                          })
                      }
                    : {
                          message:
                              customMessage ??
                              // An unreadable answer to a write: it may have been saved.
                              (isApiContractError(error)
                                  ? contractErrorMessage({ error, t })
                                  : translateRefusalReason({
                                        error,
                                        t,
                                        fallback: t('error.form.save-failed')
                                    }))
                      }
            );
        } finally {
            submitting.current = false;
        }
    }

    return {
        form,
        formProps: { ref, noValidate: true, onSubmit: handleSubmit },
        noticeProps: { formRef: ref, errors: blocked?.errors, message: blocked?.message },
        errors: blocked?.errors ?? EMPTY_ERRORS,
        clearNotice: () => setBlocked(null),
        isSubmitting
    };
}
