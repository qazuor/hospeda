import type { UnitPlanPromptView } from '@/lib/billing/unit-plan-prompt';
import type { SupportedLocale } from '@/lib/i18n';
import { Alert, LinkButton } from './ui';

/** Props of {@link UnitPlanPrompt}. */
export interface UnitPlanPromptProps {
    readonly locale: SupportedLocale;
    /** The texts of `buildUnitPlanPrompt`. */
    readonly view: UnitPlanPromptView;
    /** Localized call to action. */
    readonly ctaLabel: string;
    /** Plans page of the accommodations. */
    readonly href: string;
}

/**
 * Asks the owner of a complex or hotel to choose a plan, naming what they loaded (HOS-55).
 * Static markup, with no hydration.
 */
export function UnitPlanPrompt({ locale, view, ctaLabel, href }: UnitPlanPromptProps) {
    return (
        <div data-testid="unit-plan-prompt">
            <Alert
                tone="info"
                locale={locale}
                title={view.title}
                action={<LinkButton href={href}>{ctaLabel}</LinkButton>}
            >
                {view.body}
            </Alert>
        </div>
    );
}
