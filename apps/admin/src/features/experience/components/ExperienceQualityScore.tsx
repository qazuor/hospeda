import { useStore } from '@tanstack/react-form';
import { useMemo } from 'react';
import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { computeScore, QualityScore } from '@/components/quality-score';
import { experienceSignals } from '../config/score-signals';

type FormStore = Parameters<typeof useStore>[0];

/** Renders the experience completeness score inside the entity form provider. */
export function ExperienceQualityScore({ compact = false }: { readonly compact?: boolean }) {
    const { form } = useEntityFormContext();
    // TYPE-WORKAROUND: ReactFormApi omits the store type; use the same bridge as VenueQualityScore.
    const store = (form as unknown as { readonly store: FormStore }).store;
    const values = useStore(
        store,
        (state) => (state as { values: Record<string, unknown> }).values
    );
    const result = useMemo(() => computeScore(experienceSignals, values), [values]);

    return (
        <QualityScore
            compact={compact}
            result={result}
        />
    );
}
