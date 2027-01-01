/**
 * @file use-brochure-menu-item.tsx
 * @description The «Descargar ficha» entry of an owner card's «⋯» menu
 * (HOS-1058). A Premium brochure the plan does not grant stays visible as a
 * locked link to the vertical's plans page.
 */

import { LockIcon } from '@repo/icons';
import type { MenuItem } from '@/components/account/ui/Menu';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import {
    type BrochureDownloadButtonProps,
    useBrochureDownload
} from './BrochureDownloadButton.client';

/** What the card menu needs to offer the brochure download. */
export interface BrochureMenuItemResult {
    /** The menu entry: a download action, or a locked plans link. */
    readonly item: MenuItem;
    /** Translated failure message to show outside the menu, or `null`. */
    readonly error: string | null;
}

/**
 * Builds the brochure menu entry from the shared download controller.
 *
 * @param props - Which listing to print. See {@link BrochureDownloadButtonProps}.
 * @returns The entry and the download error, if any.
 */
export function useBrochureMenuItem(props: BrochureDownloadButtonProps): BrochureMenuItemResult {
    const { locale, vertical } = props;
    const { t } = createTranslations(locale);
    const brochure = useBrochureDownload(props);
    const label = t('listing.brochure.download');
    const item: MenuItem = brochure.locked
        ? {
              id: 'brochure',
              label: (
                  <>
                      <LockIcon
                          size="sm"
                          aria-hidden="true"
                      />{' '}
                      {label} · {t('listing.brochure.premiumBadge')}
                  </>
              ),
              href: buildUrl({ locale, path: PRICING_PAGE_PATH_BY_AUDIENCE[vertical] })
          }
        : {
              id: 'brochure',
              label: brochure.state === 'working' ? t('listing.brochure.downloading') : label,
              disabled: brochure.state === 'working',
              onSelect: () => {
                  void brochure.handleDownload();
              }
          };
    return { item, error: brochure.state === 'error' ? t('listing.brochure.error') : null };
}
