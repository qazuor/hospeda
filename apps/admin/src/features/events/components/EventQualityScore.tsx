import * as React from 'react';
import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { computeScore } from '@/components/quality-score';
import { QualityScore } from '@/components/quality-score/QualityScore';
import { useFormValues } from '@/lib/forms';
import { createEventSignals } from '../config/score-signals';

export interface EventQualityScoreProps {
    /** Compact rendering for the sticky reduced header. */
    readonly compact?: boolean;
}

/**
 * Quality-score widget specialised for events (SPEC-154 Phase 6 PR2).
 *
 * Mirrors `AccommodationQualityScore` byte-for-byte except for the signal
 * factory. Both widgets share the same engine + `QualityScore` UI; only
 * the signal config is entity-specific.
 *
 * MUST be rendered inside an EntityFormProvider — EntityPageBase places the
 * header (and therefore the `qualityScore` slot) inside the provider. The
 * widget subscribes to the form values via `useFormValues`, so the score
 * recomputes as the user types.
 */
export const EventQualityScore = React.memo(function EventQualityScoreComponent({
    compact = false
}: EventQualityScoreProps) {
    const { form } = useEntityFormContext();
    const values = useFormValues({ form });

    // Events are not verticals; can_embed_video is vertical-scoped, and the API decides.
    const hasVideoGalleryFeature = true;

    const signals = React.useMemo(() => createEventSignals({ hasVideoGalleryFeature }), []);

    const result = React.useMemo(() => computeScore(signals, values), [signals, values]);

    return (
        <QualityScore
            result={result}
            compact={compact}
        />
    );
});

EventQualityScore.displayName = 'EventQualityScore';
