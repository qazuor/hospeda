/**
 * @file ListingBadgePanel.client.tsx
 * @description «Sumá el badge a tu web» (HOS-3095): pick a badge variant, see
 * it, and copy the HTML that links it to the listing.
 *
 * ## What is interactive, and what is not
 *
 * Everything this panel shows is derived from its props: no request, no
 * session read. The page resolves the listing (owner check included) and hands
 * over the canonical URL; the island only switches between the six static
 * images and rebuilds the snippet. Its SSR output already carries the default
 * snippet, so the code is there before hydration.
 *
 * ## The copy
 *
 * `navigator.clipboard.writeText`, announced through a polite live region
 * (same contract as the kit `CopyField`). When the browser refuses the
 * clipboard, the snippet is selected so the owner can copy it by hand.
 *
 * ## The download (HOS-3190)
 *
 * Builders that put pasted HTML inside an iframe (Wix) lose the backlink, so
 * there the owner uploads an image and links it by hand. «Descargar imagen» is
 * a plain `<a href download>` to the 2x PNG of the selected variant: a real
 * link, keyboard-operable with no script, named after the variant.
 *
 * @module components/shared/badge/ListingBadgePanel
 */

import { CheckIcon, CopyIcon, DownloadIcon } from '@repo/icons';
import type { JSX } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import {
    Button,
    COPY_FEEDBACK_MS,
    CopyField,
    Field,
    LinkButton,
    Radio,
    RadioGroup,
    Textarea
} from '@/components/account/ui';
import {
    buildListingBadgeImagePath,
    buildListingBadgeImageUrl,
    buildListingBadgePngFilename,
    buildListingBadgePngPath,
    buildListingBadgeSnippet,
    buildListingBadgeTargetUrl,
    LISTING_BADGE_DEFAULT_VARIANT,
    LISTING_BADGE_SIZE_IDS,
    LISTING_BADGE_SIZES,
    LISTING_BADGE_TEXT,
    LISTING_BADGE_THEMES,
    type ListingBadgeSize,
    type ListingBadgeTheme
} from '@/lib/badge/listing-badge';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ListingBadgePanel.module.css';

/** Props of {@link ListingBadgePanel}. */
export interface ListingBadgePanelProps {
    /** Active locale of the portal copy (the badge itself is always Spanish). */
    readonly locale: SupportedLocale;
    /** The configured public site URL: serves the badge images. */
    readonly siteUrl: string;
    /** The listing's canonical absolute URL: where the badge links. */
    readonly listingUrl: string;
}

type CopyStatus = 'idle' | 'copied' | 'failed';

/** i18n key of each theme's label. */
const THEME_LABEL_KEYS: Readonly<Record<ListingBadgeTheme, string>> = {
    light: 'listing.owner.badgePage.themeLight',
    dark: 'listing.owner.badgePage.themeDark'
};

/** i18n key of each size's label. */
const SIZE_LABEL_KEYS: Readonly<Record<ListingBadgeSize, string>> = {
    sm: 'listing.owner.badgePage.sizeSm',
    md: 'listing.owner.badgePage.sizeMd',
    lg: 'listing.owner.badgePage.sizeLg'
};

/** Narrows a radio value to a theme, keeping the current one otherwise. */
function toTheme(value: string, current: ListingBadgeTheme): ListingBadgeTheme {
    return (LISTING_BADGE_THEMES as readonly string[]).includes(value)
        ? (value as ListingBadgeTheme)
        : current;
}

/** Narrows a radio value to a size, keeping the current one otherwise. */
function toSize(value: string, current: ListingBadgeSize): ListingBadgeSize {
    return (LISTING_BADGE_SIZE_IDS as readonly string[]).includes(value)
        ? (value as ListingBadgeSize)
        : current;
}

/**
 * ListingBadgePanel — variant picker, live preview and copyable snippet.
 *
 * @param props - {@link ListingBadgePanelProps}.
 * @returns The panel element.
 *
 * @example
 * ```astro
 * <ListingBadgePanel client:idle locale={locale} siteUrl={siteUrl} listingUrl={listingUrl} />
 * ```
 */
export function ListingBadgePanel({
    locale,
    siteUrl,
    listingUrl
}: ListingBadgePanelProps): JSX.Element {
    const { t } = createTranslations(locale);
    const [theme, setTheme] = useState<ListingBadgeTheme>(LISTING_BADGE_DEFAULT_VARIANT.theme);
    const [size, setSize] = useState<ListingBadgeSize>(LISTING_BADGE_DEFAULT_VARIANT.size);
    const [status, setStatus] = useState<CopyStatus>('idle');
    const snippetRef = useRef<HTMLTextAreaElement>(null);
    const snippetId = useId();
    const downloadHintId = useId();

    const variant = { theme, size };
    const snippet = buildListingBadgeSnippet({ siteUrl, listingUrl, variant });
    const { width, height } = LISTING_BADGE_SIZES[size];

    useEffect(() => {
        if (status === 'idle') return;
        const timer = setTimeout(() => setStatus('idle'), COPY_FEEDBACK_MS);
        return () => clearTimeout(timer);
    }, [status]);

    const handleCopy = async (): Promise<void> => {
        try {
            await navigator.clipboard.writeText(snippet);
            setStatus('copied');
        } catch {
            snippetRef.current?.select();
            setStatus('failed');
        }
    };

    const message =
        status === 'copied'
            ? t('listing.owner.badgePage.copied')
            : status === 'failed'
              ? t('listing.owner.badgePage.copyFailed')
              : '';

    return (
        <div
            className={styles.panel}
            data-testid="listing-badge-panel"
        >
            <div className={styles.controls}>
                <RadioGroup
                    legend={t('listing.owner.badgePage.themeLegend')}
                    hint={t('listing.owner.badgePage.themeHint')}
                    locale={locale}
                    value={theme}
                    onValueChange={(value) => {
                        setTheme((current) => toTheme(value, current));
                        setStatus('idle');
                    }}
                >
                    {LISTING_BADGE_THEMES.map((id) => (
                        <Radio
                            key={id}
                            value={id}
                            label={t(THEME_LABEL_KEYS[id])}
                            data-testid={`listing-badge-theme-${id}`}
                        />
                    ))}
                </RadioGroup>
                <RadioGroup
                    legend={t('listing.owner.badgePage.sizeLegend')}
                    locale={locale}
                    value={size}
                    onValueChange={(value) => {
                        setSize((current) => toSize(value, current));
                        setStatus('idle');
                    }}
                >
                    {LISTING_BADGE_SIZE_IDS.map((id) => (
                        <Radio
                            key={id}
                            value={id}
                            label={t(SIZE_LABEL_KEYS[id], undefined, {
                                width: LISTING_BADGE_SIZES[id].width,
                                height: LISTING_BADGE_SIZES[id].height
                            })}
                            data-testid={`listing-badge-size-${id}`}
                        />
                    ))}
                </RadioGroup>
            </div>

            <figure
                className={styles.preview}
                data-preview-theme={theme}
            >
                <img
                    src={buildListingBadgeImagePath(variant)}
                    alt={LISTING_BADGE_TEXT}
                    lang="es"
                    width={width}
                    height={height}
                    className={styles.previewImage}
                    data-testid="listing-badge-preview"
                />
                <figcaption className={styles.caption}>
                    {t('listing.owner.badgePage.previewCaption')}
                </figcaption>
            </figure>

            <Field
                label={t('listing.owner.badgePage.snippetLabel')}
                hint={t('listing.owner.badgePage.snippetHint')}
                locale={locale}
                id={snippetId}
            >
                <Textarea
                    ref={snippetRef}
                    readOnly
                    rows={4}
                    value={snippet}
                    spellCheck={false}
                    className={styles.snippet}
                    onFocus={(event) => event.currentTarget.select()}
                    data-testid="listing-badge-snippet"
                />
            </Field>

            <div className={styles.copyRow}>
                <Button
                    variant="primary"
                    onClick={() => {
                        void handleCopy();
                    }}
                    data-testid="listing-badge-copy"
                >
                    {status === 'copied' ? (
                        <CheckIcon
                            size={16}
                            aria-hidden="true"
                        />
                    ) : (
                        <CopyIcon
                            size={16}
                            aria-hidden="true"
                        />
                    )}
                    {t('listing.owner.badgePage.copy')}
                </Button>
                <p
                    className={styles.status}
                    data-status={status}
                    role="status"
                    aria-live="polite"
                    data-testid="listing-badge-copy-status"
                >
                    {message}
                </p>
            </div>

            <div className={styles.urls}>
                <p className={styles.urlsIntro}>{t('listing.owner.badgePage.urlsIntro')}</p>
                <div className={styles.downloadRow}>
                    <LinkButton
                        variant="secondary"
                        href={buildListingBadgePngPath(variant)}
                        download={buildListingBadgePngFilename(variant)}
                        type="image/png"
                        aria-describedby={downloadHintId}
                        data-testid="listing-badge-download"
                    >
                        <DownloadIcon
                            size={16}
                            aria-hidden="true"
                        />
                        {t('listing.owner.badgePage.download')}
                    </LinkButton>
                    <p
                        id={downloadHintId}
                        className={styles.downloadHint}
                    >
                        {t('listing.owner.badgePage.downloadHint', undefined, { width, height })}
                    </p>
                </div>
                <CopyField
                    label={t('listing.owner.badgePage.linkUrlLabel')}
                    value={buildListingBadgeTargetUrl({ listingUrl, variant })}
                    locale={locale}
                />
                <CopyField
                    label={t('listing.owner.badgePage.imageUrlLabel')}
                    value={buildListingBadgeImageUrl({ siteUrl, variant })}
                    locale={locale}
                />
            </div>
        </div>
    );
}
