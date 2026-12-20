import { buttonClassName } from '@/components/account/ui/button-class';
import { OptionCard, OptionCardGrid } from '@/components/account/ui/OptionCard';
import {
    type AddonEventChoice,
    describeAddonEventWhen,
    featuredEventEditorPath
} from '@/lib/billing/addon-featured-event';
import type { createTranslations, SupportedLocale } from '@/lib/i18n';
import styles from './AddonPurchase.module.css';

type Translate = ReturnType<typeof createTranslations>['t'];

/**
 * HOS-2288: choose the venue event a featured event add-on boosts. Each event reads as its title
 * and when it happens (a day, or a weekday), never as an id. With no choosable event the offer
 * stays visible but cannot advance: the owner is sent to the agenda editor to load one (AC-9).
 */
export function AddonEventPicker(input: {
    readonly events: readonly AddonEventChoice[];
    readonly listingId: string;
    readonly locale: SupportedLocale;
    readonly onSelect: (event: AddonEventChoice) => void;
    readonly t: Translate;
}) {
    const { t, locale } = input;
    return (
        <section
            className={styles.section}
            aria-label={t('billing.addonPurchase.event.choose')}
            data-testid="addon-event-step"
        >
            <h2>{t('billing.addonPurchase.event.choose')}</h2>
            {input.events.length === 0 ? (
                <div
                    className={styles.lines}
                    data-testid="addon-event-empty"
                >
                    <p>{t('billing.addonPurchase.event.none')}</p>
                    <a
                        className={buttonClassName({
                            variant: 'secondary',
                            size: 'md',
                            className: styles.confirm
                        })}
                        data-testid="addon-event-editor-link"
                        href={featuredEventEditorPath({ listingId: input.listingId, locale })}
                    >
                        {t('billing.addonPurchase.event.goToEditor')}
                    </a>
                </div>
            ) : (
                <OptionCardGrid>
                    {input.events.map((event) => (
                        <OptionCard
                            key={event.id}
                            data-testid={`addon-event-${event.id}`}
                            onClick={() => input.onSelect(event)}
                            title={event.title}
                            meta={describeAddonEventWhen({ event, locale, t })}
                        />
                    ))}
                </OptionCardGrid>
            )}
        </section>
    );
}
