import { type RefObject, useEffect, useState } from 'react';
import { FormErrorSummary } from '@/components/entity-pages/FormErrorSummary';
import { useTranslations } from '@/hooks/use-translations';

function controlLabel(
    control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement
) {
    const label = control.labels?.[0]?.cloneNode(true);
    if (label instanceof HTMLElement) {
        // A label that wraps its control would add the text of the control to the name.
        for (const child of label.querySelectorAll(
            '[aria-hidden="true"], select, textarea, button'
        ))
            child.remove();
    }
    return control.getAttribute('aria-label') || label?.textContent?.trim() || control.name;
}

function formControls(form: HTMLFormElement | null) {
    return Array.from(
        form?.querySelectorAll<
            HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement
        >(
            'input[name]:not([type="hidden"]):not(:disabled), textarea[name]:not(:disabled), select[name]:not(:disabled), button[name][aria-invalid]:not(:disabled)'
        ) ?? []
    );
}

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
    const [fieldLabels, setFieldLabels] = useState<ReadonlyMap<string, string>>(new Map());
    // The draft form may just have remounted (e.g. Back from review). Read only committed controls.
    useEffect(() => {
        if (!errors) return;
        const labels = new Map(
            formControls(formRef.current).map((field) => [field.name, controlLabel(field)])
        );
        setFieldLabels((previous) =>
            previous.size === labels.size &&
            [...labels].every(([name, label]) => previous.get(name) === label)
                ? previous
                : labels
        );
    });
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
            onGoToField={(name) =>
                formControls(formRef.current)
                    .find((field) => field.name === name)
                    ?.focus()
            }
        />
    );
}
