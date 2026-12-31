import { AccommodationAdminSchema, EntitlementKeyEnum } from '@repo/schemas';
import * as React from 'react';
import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { computeScore } from '@/components/quality-score';
import { QualityScore } from '@/components/quality-score/QualityScore';
import { useEffectiveSet } from '@/features/billing/use-effective-set';
import { useFormValues } from '@/lib/forms';
import { createAccommodationSignals } from '../config/score-signals';

export interface AccommodationQualityScoreProps {
    /**
     * Compact rendering for the sticky reduced header. The route flips this
     * via the EntityPageHeader's `isReduced` flag — the route can keep
     * declaring the widget as a render function and forward the bit through.
     */
    readonly compact?: boolean;
}

/**
 * Quality-score widget specialised for accommodation.
 *
 * MUST be rendered inside an EntityFormProvider — EntityPageBase places the
 * header (and therefore the `qualityScore` slot) inside the provider for
 * exactly this reason. The component subscribes to TanStack Form's store via
 * `useFormValues`, so the score recomputes as the host types (spec §4.9 "en vivo
 * en edit"). In view mode the form's initial values mirror the loaded entity,
 * giving the same widget a stable snapshot without any extra plumbing.
 */
export const AccommodationQualityScore = React.memo(function AccommodationQualityScoreComponent({
    compact = false
}: AccommodationQualityScoreProps) {
    const { form } = useEntityFormContext();
    const { has, isLoading: entitlementsLoading } = useEffectiveSet();

    // The engine is pure so recomputation is cheap (~10 signals per pass).
    // The widget re-renders only when the values change.
    const values = useFormValues({ form });

    // Feature availability comes straight from the entitlements resolver
    // (SPEC-171): staff receive every entitlement (`has` → true) so they are
    // never gated, HOSTs depend on their plan. While entitlements are loading
    // we fail-open to avoid flashing the gated state.
    const hasVideoGalleryFeature = entitlementsLoading || has(EntitlementKeyEnum.CAN_EMBED_VIDEO);

    // The form keeps every value of the loaded entity, the category included.
    const family = AccommodationAdminSchema.shape.family.safeParse(values.family).data;

    const signals = React.useMemo(
        () => createAccommodationSignals({ hasVideoGalleryFeature, family }),
        [hasVideoGalleryFeature, family]
    );

    const result = React.useMemo(() => computeScore(signals, values), [signals, values]);

    return (
        <QualityScore
            result={result}
            compact={compact}
        />
    );
});

AccommodationQualityScore.displayName = 'AccommodationQualityScore';
