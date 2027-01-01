import { resolveValidationMessage, type TranslationKey } from '@repo/i18n';
import { createFormHook, createFormHookContexts, useSelector } from '@tanstack/react-form';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { ZodType } from 'zod';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError, parseApiValidationErrors } from '@/lib/errors';
import { fieldErrorText } from './field-error-text';
import { focusFirstInvalid } from './focus-first-invalid';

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
    readonly attempt: number;
    readonly errors?: Record<string, string>;
    readonly message?: string;
}

const EMPTY_ERRORS: Readonly<Record<string, string>> = {};

/**
 * Submit a non-entity form through its schema and report a blocked save in one place.
 * Spread `formProps` on the native form and render `SubmitNotice` with `noticeProps`.
 * Controls use their field path as `name` and read `errors[field.name]` for their
 * inline message and invalid state. Save errors never reset the draft.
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
    const translate = (key: string, params?: Record<string, unknown>) =>
        t(key as TranslationKey, params);
    const invalidValue = t('admin-entities.formErrors.invalidValue');
    const translateIssue = (key: string) => {
        const message = resolveValidationMessage({ key, t: translate });
        return message === key ? invalidValue : message;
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
            setBlocked({
                attempt: formApi.state.submissionAttempts,
                errors: Object.fromEntries(errors)
            });
        },
        onSubmit: async ({ value }) => {
            // Standard Schema validates but TanStack supplies the original input here.
            await onSave(schema.parse(value));
        }
    });
    const isSubmitting = useSelector(form.store, (state) => state.isSubmitting);
    const invalidAttempt = blocked?.errors ? blocked.attempt : undefined;

    useEffect(() => {
        if (invalidAttempt !== undefined) focusFirstInvalid({ form: ref.current });
    }, [invalidAttempt]);

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        event.stopPropagation();
        if (submitting.current || form.state.isSubmitting) return;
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
            const attempt = form.state.submissionAttempts;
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
                          attempt,
                          errors: Object.fromEntries(
                              Object.entries(errors).map(([path, text]) => [
                                  fieldPath(path, form.state.values),
                                  text
                              ])
                          )
                      }
                    : { attempt, message: customMessage ?? t('error.form.save-failed') }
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
