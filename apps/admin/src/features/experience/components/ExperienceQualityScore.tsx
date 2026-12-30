import { useMemo } from 'react';
import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { computeScore, QualityScore } from '@/components/quality-score';
import { useFormValues } from '@/lib/forms';
import { experienceSignals } from '../config/score-signals';

/** Renders the experience completeness score inside the entity form provider. */
export function ExperienceQualityScore({ compact = false }: { readonly compact?: boolean }) {
    const { form } = useEntityFormContext();
    const values = useFormValues({ form });
    const result = useMemo(() => computeScore(experienceSignals, values), [values]);

    return (
        <QualityScore
            compact={compact}
            result={result}
        />
    );
}
