/**
 * @file PublishButtonNotices.tsx
 * @description What the publish button shows in its place when the API refuses for the plan's cap
 * (HOS-1977) or for something missing in the listing (H-94).
 */

import type { AccommodationPublishRequirementId } from '@repo/schemas';
import { type JSX, useEffect, useState } from 'react';
import { LinkButton } from '@/components/account/ui/LinkButton';
import type { PublishVerticalSlug } from '@/lib/api/endpoints-protected';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import {
    CAP_ADDON_CTA_KEY,
    type CapAddonOffer,
    capAddonHref,
    findCapAddonOffer
} from '@/lib/billing/addon-cap-offer';
import { getAddonName } from '@/lib/billing/addon-purchase';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { resolvePublishEditorPath, resolvePublishPricingPath } from '@/lib/publish/publish-listing';
import { joinPublishRequirementLabels } from '@/lib/publish/publish-refusal-text';
import { buildUrl } from '@/lib/urls';
import styles from './PublishButton.module.css';

/** Props of {@link PublishLimitNotice}. */
export interface PublishLimitNoticeProps {
    readonly locale: SupportedLocale;
    readonly vertical: PublishVerticalSlug;
}

/**
 * The plan's publishing cap is full: a bigger plan, or the add-on that widens it.
 *
 * @param props - See {@link PublishLimitNoticeProps}.
 */
export function PublishLimitNotice({ locale, vertical }: PublishLimitNoticeProps): JSX.Element {
    /** HOS-2632: the catalog add-on that widens the cap, read once the cap is hit. */
    const [capAddon, setCapAddon] = useState<CapAddonOffer | null>(null);
    const { t } = createTranslations(locale);
    useEffect(() => {
        let alive = true;
        void billingAddonApi
            .offers()
            .then((result) => {
                if (alive && result.ok) {
                    setCapAddon(findCapAddonOffer({ offers: result.data.items, vertical }));
                }
            })
            .catch(() => {
                // The plan change stays as the only way out.
            });
        return () => {
            alive = false;
        };
    }, [vertical]);
    return (
        <span
            role="alert"
            className={styles.subscribeToPublish}
            data-testid="publish-limit-reached"
        >
            <span>{t('publish.limitReached.body')}</span>
            <LinkButton href={buildUrl({ locale, path: resolvePublishPricingPath({ vertical }) })}>
                {t('publish.limitReached.cta')}
            </LinkButton>
            {capAddon && (
                <LinkButton
                    variant="secondary"
                    href={capAddonHref({ locale, vertical, slug: capAddon.slug })}
                    data-testid="publish-limit-reached-addon"
                >
                    {t(CAP_ADDON_CTA_KEY, undefined, {
                        name: getAddonName({ offer: { ...capAddon, description: null }, t }),
                        price: formatPrice({
                            amount: capAddon.price / 100,
                            currency: capAddon.currency,
                            locale
                        })
                    })}
                </LinkButton>
            )}
        </span>
    );
}

/** Props of {@link PublishMissingNotice}. */
export interface PublishMissingNoticeProps {
    readonly locale: SupportedLocale;
    readonly vertical: PublishVerticalSlug;
    readonly listingId: string;
    /** What the API said is missing. */
    readonly missing: readonly AccommodationPublishRequirementId[];
    /** The sentence, with a `{{fields}}` placeholder (already translated). */
    readonly message: string;
    /** Label of the link to the editor (already translated). */
    readonly cta: string;
}

/**
 * Publish failed on completeness. The banner points at the editor and names the fields the SERVER
 * reported, so the host is never sent to correct something that is already filled in.
 *
 * @param props - See {@link PublishMissingNoticeProps}.
 */
export function PublishMissingNotice({
    locale,
    vertical,
    listingId,
    missing,
    message,
    cta
}: PublishMissingNoticeProps): JSX.Element {
    const { t } = createTranslations(locale);
    const editUrl = buildUrl({
        locale,
        path: resolvePublishEditorPath({ vertical, id: listingId })
    });
    // Falls back to the generic sentence only when the server sent no
    // recognisable reason — an old API build, say. It is vague, but it
    // never claims a specific field is missing when it is not.
    const fieldList = joinPublishRequirementLabels({ ids: missing, t });
    const text =
        fieldList.length > 0
            ? message.replace('{{fields}}', fieldList)
            : message.replace('{{fields}}', '').trim();
    return (
        <span
            role="alert"
            style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '6px',
                alignItems: 'center',
                width: '100%'
            }}
        >
            <span
                style={{
                    fontSize: '0.8125rem',
                    color: 'var(--core-foreground)',
                    width: '100%'
                }}
            >
                {text}
            </span>
            <LinkButton href={editUrl}>{cta}</LinkButton>
        </span>
    );
}
