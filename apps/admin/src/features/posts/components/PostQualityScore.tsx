import * as React from 'react';
import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { computeScore } from '@/components/quality-score';
import { QualityScore } from '@/components/quality-score/QualityScore';
import { useFormValues } from '@/lib/forms';
import { createPostSignals } from '../config/score-signals';

export interface PostQualityScoreProps {
    /** Compact rendering for the sticky reduced header. */
    readonly compact?: boolean;
}

/**
 * Quality-score widget specialised for posts (SPEC-154 Phase 6 PR3).
 *
 * Byte-for-byte mirror of Accommodation/EventQualityScore except for the
 * signal factory. Reuses the shared `QualityScore` UI + engine.
 *
 * MUST be rendered inside an EntityFormProvider — EntityPageBase places
 * the header (and therefore the `qualityScore` slot) inside the provider.
 * Subscribes to the form values via `useFormValues` so the score
 * recomputes live as the editor types.
 */
export const PostQualityScore = React.memo(function PostQualityScoreComponent({
    compact = false
}: PostQualityScoreProps) {
    const { form } = useEntityFormContext();
    const values = useFormValues({ form });

    // Posts are not verticals; can_embed_video is vertical-scoped, and the API decides.
    const hasVideoGalleryFeature = true;

    const signals = React.useMemo(() => createPostSignals({ hasVideoGalleryFeature }), []);

    const result = React.useMemo(() => computeScore(signals, values), [signals, values]);

    return (
        <QualityScore
            result={result}
            compact={compact}
        />
    );
});

PostQualityScore.displayName = 'PostQualityScore';
