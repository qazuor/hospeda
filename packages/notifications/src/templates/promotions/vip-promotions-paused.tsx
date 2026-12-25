import { Link, Text } from '@react-email/components';
import { Button, Callout, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Locales this notice is written in (HOS-2589). */
export type VipPromotionsPausedLocale = 'es' | 'en' | 'pt';

/** One paused promotion: its title and the promotions page OF ITS OWN vertical. */
export interface VipPromotionsPausedItem {
    readonly title: string;
    /** Absolute link to the promotions page of the promotion's vertical. */
    readonly url: string;
}

/** Props of {@link VipPromotionsPaused}. */
export interface VipPromotionsPausedProps {
    readonly recipientName: string;
    readonly locale: VipPromotionsPausedLocale;
    /** The paused promotions, each with its vertical's promotions link. Never empty. */
    readonly promotions: readonly VipPromotionsPausedItem[];
    /** Absolute link to the owner's add-ons page (HOS-2706), filtered by vertical when there is one. */
    readonly addonsUrl: string;
}

/** Copy per locale. Kept here because this package does not use `@repo/i18n`. */
const COPY = {
    es: {
        preview: 'Pausamos tus promociones «Solo VIP»',
        heading: 'Pausamos tus promociones «Solo VIP»',
        greeting: (name: string) => (name.trim() ? `Hola, ${name.trim()}:` : 'Hola:'),
        reason: 'Tu plan no incluye «Solo VIP»: se consigue con el complemento «Solo VIP» o con el plan Premium. Por eso pausamos estas promociones. No las borramos ni las cambiamos:',
        next: 'Podés reanudarlas como «Para todos» cuando quieras. Para volver a «Solo VIP», sumá el complemento «Solo VIP» o pasate al plan Premium.',
        cta: 'Conseguir el complemento «Solo VIP»'
    },
    en: {
        preview: 'We paused your «VIP only» promotions',
        heading: 'We paused your «VIP only» promotions',
        greeting: (name: string) => (name.trim() ? `Hi ${name.trim()},` : 'Hi,'),
        reason: 'Your plan does not include «VIP only»: get it with the «VIP only» add-on or the Premium plan. That is why we paused these promotions. We did not delete or change them:',
        next: 'You can resume them as «For everyone» at any time. To go back to «VIP only», add the «VIP only» add-on or move to the Premium plan.',
        cta: 'Get the «VIP only» add-on'
    },
    pt: {
        preview: 'Pausamos suas promoções «Só VIP»',
        heading: 'Pausamos suas promoções «Só VIP»',
        greeting: (name: string) => (name.trim() ? `Olá, ${name.trim()}:` : 'Olá:'),
        reason: 'Seu plano não inclui «Só VIP»: ele vem com o complemento «Só VIP» ou com o plano Premium. Por isso pausamos estas promoções. Não as apagamos nem alteramos:',
        next: 'Você pode retomá-las como «Para todos» quando quiser. Para voltar a «Só VIP», adicione o complemento «Só VIP» ou passe para o plano Premium.',
        cta: 'Obter o complemento «Só VIP»'
    }
} as const;

/** Subject per locale. */
const SUBJECT = {
    es: (n: number) =>
        n === 1 ? 'Pausamos 1 promoción «Solo VIP»' : `Pausamos ${n} promociones «Solo VIP»`,
    en: (n: number) =>
        n === 1 ? 'We paused 1 «VIP only» promotion' : `We paused ${n} «VIP only» promotions`,
    pt: (n: number) =>
        n === 1 ? 'Pausamos 1 promoção «Só VIP»' : `Pausamos ${n} promoções «Só VIP»`
} as const;

/**
 * Builds the localised subject of the notice.
 *
 * @param input - Locale and the number of paused promotions.
 * @returns `{ subject }`.
 */
export function buildVipPromotionsPausedSubject(input: {
    readonly locale: VipPromotionsPausedLocale;
    readonly count: number;
}): { readonly subject: string } {
    return { subject: SUBJECT[input.locale](input.count) };
}

/**
 * Tells an owner which «Solo VIP» promotions were paused because their plan lost
 * `vip_only_promotions` (HOS-2589 D-8, AC-36). Each promotion links to its own
 * vertical's promotions page, and the call to action offers the «Solo VIP» add-on
 * (or Premium, in the copy) (HOS-2706). Carries no tourist data.
 *
 * @param props - Template data.
 */
export function VipPromotionsPaused({
    recipientName,
    locale,
    promotions,
    addonsUrl
}: VipPromotionsPausedProps) {
    const copy = COPY[locale];
    return (
        <EmailLayout
            locale={locale}
            previewText={copy.preview}
        >
            <Heading>{copy.heading}</Heading>
            <Text style={styles.paragraph}>{copy.greeting(recipientName)}</Text>
            <Text style={styles.paragraph}>{copy.reason}</Text>
            <Callout tone="warning">
                {promotions.map((promotion) => (
                    <Text
                        key={`${promotion.url}|${promotion.title}`}
                        style={styles.item}
                    >
                        ·{' '}
                        <Link
                            href={promotion.url}
                            style={styles.link}
                        >
                            {promotion.title}
                        </Link>
                    </Text>
                ))}
            </Callout>
            <Text style={styles.paragraph}>{copy.next}</Text>
            <Button href={addonsUrl}>{copy.cta}</Button>
        </EmailLayout>
    );
}

const styles = {
    paragraph: { color: '#475569', fontSize: '16px', lineHeight: '24px', margin: '0 0 16px' },
    link: { color: '#0f172a', textDecoration: 'underline' },
    item: { color: '#0f172a', fontSize: '15px', lineHeight: '22px', margin: '0 0 4px' }
};
