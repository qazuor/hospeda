/**
 * Renders a quality score next to a real field of the same form.
 *
 * The context never changes here, so the score only moves if the widget itself follows the form:
 * under the real provider, which re-renders on every change, a widget that stopped listening
 * would still look right.
 */
import { useForm } from '@tanstack/react-form';
import { render } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import {
    EntityFormContext,
    type EntityFormContextValue
} from '@/components/entity-form/context/EntityFormContext';

interface ScoreFormProps {
    readonly initialValues: Record<string, unknown>;
    readonly children: ReactNode;
}

function ScoreForm({ initialValues, children }: ScoreFormProps) {
    const form = useForm({ defaultValues: initialValues });
    // The scores only read the form of the context.
    const [context] = useState(() => ({ form }) as unknown as EntityFormContextValue);
    return (
        <EntityFormContext.Provider value={context}>
            <form.Field name="summary">
                {(field) => (
                    <input
                        aria-label="summary"
                        value={String(field.state.value ?? '')}
                        onChange={(event) => field.handleChange(event.target.value)}
                    />
                )}
            </form.Field>
            {children}
        </EntityFormContext.Provider>
    );
}

/** Renders `score` with a `summary` field that writes to the same form. */
export function renderQualityScore({
    score,
    initialValues = {}
}: {
    readonly score: ReactNode;
    readonly initialValues?: Record<string, unknown>;
}) {
    return render(<ScoreForm initialValues={initialValues}>{score}</ScoreForm>);
}
