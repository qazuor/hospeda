import type { RefObject } from 'react';
import { FormErrorSummary } from '@/components/entity-pages/FormErrorSummary';
import { useTranslations } from '@/hooks/use-translations';

/** Announce a blocked save, with navigation only to controls in this form. */
export function SubmitNotice({
    formRef,
    errors,
    message
}: {
    readonly formRef: RefObject<HTMLFormElement | null>;
    readonly errors?: Readonly<Record<string, string>>;
    readonly message?: string;
}) {
    const { t } = useTranslations();
    if (message)
        return (
            <p
                role="alert"
                className="text-destructive text-sm"
            >
                {message}
            </p>
        );
    if (!errors) return null;

    const controls = [
        ...(formRef.current?.querySelectorAll<
            HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >('input[name]:not([type="hidden"]), textarea[name], select[name]') ?? [])
    ];
    const fieldLabels = new Map(
        controls.map((field) => [
            field.name,
            field.labels?.[0]?.textContent?.trim() || field.getAttribute('aria-label') || field.name
        ])
    );
    const count = Object.keys(errors).filter((field) => field !== '_form').length;

    return (
        <FormErrorSummary
            errors={errors}
            fieldLabels={fieldLabels}
            title={
                count === 1
                    ? t('admin-entities.formErrors.submitOne')
                    : count > 1
                      ? t('admin-entities.formErrors.submitMany', { count })
                      : undefined
            }
            onGoToField={(name) => controls.find((field) => field.name === name)?.focus()}
        />
    );
}
