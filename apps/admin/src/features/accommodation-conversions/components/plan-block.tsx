import type { ConversionPlan } from '@repo/schemas';
import { type ReactNode, useId } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import type { ConversionListingData } from '../hooks/useConversionListings';
import type { ConversionFacts } from '../utils/conversion-facts';

/** The look of the selects of the editor. */
export const SELECT_CLASS =
    'h-10 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60';

/** What every block of the editor of a plan receives. */
export interface PlanBlockProps {
    readonly plan: ConversionPlan;
    readonly facts: ConversionFacts;
    /** The listings of the conversion, by id. */
    readonly listings: ReadonlyMap<string, ConversionListingData>;
    readonly isDisabled: boolean;
    readonly onPlanChange: (plan: ConversionPlan) => void;
}

/** A titled part of the editor. */
export function PlanBlock({
    title,
    hint,
    children
}: {
    readonly title: string;
    readonly hint?: string;
    readonly children: ReactNode;
}) {
    const titleId = useId();
    return (
        <section
            aria-labelledby={titleId}
            className="space-y-4 rounded-lg border p-4"
        >
            <div>
                <h2
                    id={titleId}
                    className="font-semibold text-lg"
                >
                    {title}
                </h2>
                {hint ? <p className="text-muted-foreground text-sm">{hint}</p> : null}
            </div>
            {children}
        </section>
    );
}

/** Marks what a listing has since the plan was adjusted to it. */
export function NewMark() {
    const { t } = useTranslations();
    return (
        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-medium text-xs">
            {t('admin-pages.accommodationConversions.editor.new')}
        </span>
    );
}
