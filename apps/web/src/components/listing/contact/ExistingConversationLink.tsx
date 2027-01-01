import { GradientButton } from '@/components/ui/GradientButtonReact';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';

/** Props of {@link ExistingConversationLink}. */
export interface ExistingConversationLinkProps {
    readonly href: string | undefined;
    readonly label: string;
    readonly locale: SupportedLocale;
}

/**
 * Sends a visitor who already wrote to this listing to their conversation.
 *
 * @param props - See {@link ExistingConversationLinkProps}.
 */
export function ExistingConversationLink({ href, label, locale }: ExistingConversationLinkProps) {
    const { t } = createTranslations(locale);
    return (
        <>
            <p>{t('accommodations.detail.listingContact.card.existingConversation')}</p>
            <GradientButton
                href={href}
                label={label}
                variant="accent"
                flat
                size="md"
            />
        </>
    );
}
