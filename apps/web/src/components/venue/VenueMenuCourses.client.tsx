/**
 * @file VenueMenuCourses.client.tsx
 * @description The structured carta (HOS-895): a `Repeater` of courses, each
 * with its translations and a nested `Repeater` of dishes (HOS-2490). Every
 * edit lands in the local draft; the editor save bar commits it (HOS-2487).
 */

import type { JSX } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Field } from '@/components/account/ui/Field';
import { Repeater } from '@/components/account/ui/Repeater';
import { Textarea } from '@/components/account/ui/Textarea';
import { TextInput } from '@/components/account/ui/TextInput';
import { useMyEntitlements } from '@/hooks/useMyEntitlements';
import {
    VENUE_MENU_SECTION_DESCRIPTION_MAX_LENGTH,
    VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION
} from '@/lib/api/venue-menu-translation';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { centsToPesosInputValue } from '@/lib/listing/price-units';
import {
    menuTranslationCandidates,
    useMenuTranslationProposals
} from './use-menu-translation-proposals';
import type { VenueMenuState } from './use-venue-menu';
import { VenueMenuDishFields } from './VenueMenuDishFields.client';
import styles from './VenueMenuManager.module.css';
import { VenueMenuProposalReview } from './VenueMenuProposalReview.client';
import type { MenuTranslationPatch } from './VenueMenuTranslationFields.client';
import { VenueMenuTranslationFields } from './VenueMenuTranslationFields.client';
import type { MenuItemDraft } from './venue-menu-draft';

/** The collapsed row's line: price, and whether the dish is off. */
function dishSummary({ item, t }: { readonly item: MenuItemDraft; readonly t: TranslationFn }) {
    const price =
        item.priceCents === null
            ? t('venue.owner.editor.menuManager.itemPricePlaceholder', 'A consultar')
            : `$${centsToPesosInputValue({ cents: item.priceCents })}`;
    return item.isAvailable
        ? price
        : `${price} · ${t('venue.owner.editor.lockedSection.unavailable', 'No disponible')}`;
}

/** Props of {@link VenueMenuCourses}. */
export interface VenueMenuCoursesProps {
    readonly listingId: string;
    readonly t: TranslationFn;
    readonly locale: SupportedLocale;
    readonly menu: VenueMenuState;
    /** The carta cannot be edited (gate or refused save). */
    readonly readOnly: boolean;
    readonly translationPlanName?: string | null;
    /** Per section, the dishes the last save refused. */
    readonly invalidDishes?: readonly ReadonlySet<number>[];
}

/**
 * The courses and their dishes.
 *
 * @param props - See {@link VenueMenuCoursesProps}.
 * @returns The two-level repeater.
 */
export function VenueMenuCourses({
    listingId,
    t,
    locale,
    menu,
    readOnly,
    translationPlanName,
    invalidDishes
}: VenueMenuCoursesProps): JSX.Element {
    const busy = menu.state !== 'idle';
    const { has } = useMyEntitlements({ vertical: 'venue' });
    const canPropose =
        !readOnly &&
        !menu.isTranslationLocked &&
        has('manage_venue_menu') &&
        has('multilingual_venue_menu') &&
        has('ai_translate');
    const ai = useMenuTranslationProposals({ listingId, sections: menu.sections, locale, t });
    const menuCandidates = menuTranslationCandidates({ sections: menu.sections });
    const disabled = ai.busy || busy;
    function review({
        row,
        maxNameLength,
        onAccept
    }: {
        readonly row: (typeof menuCandidates)[number]['row'];
        readonly maxNameLength: number;
        readonly onAccept: (patch: MenuTranslationPatch) => void;
    }) {
        const proposal = ai.proposalFor({ row });
        if (!canPropose || !proposal) return null;
        return (
            <VenueMenuProposalReview
                key={JSON.stringify(proposal)}
                t={t}
                proposal={proposal}
                maxNameLength={maxNameLength}
                disabled={disabled}
                onAccept={(patch) => {
                    onAccept(patch);
                    ai.discard({ row });
                }}
                onDiscard={() => ai.discard({ row })}
            />
        );
    }
    function translateButton(label: string, candidates: typeof menuCandidates) {
        return (
            canPropose && (
                <Button
                    size="sm"
                    variant="ghost"
                    className={styles.aiAction}
                    disabled={disabled || !candidates.some(({ row }) => row.name.trim())}
                    onClick={() => {
                        void ai.request({ candidates });
                    }}
                >
                    {label}
                </Button>
            )
        );
    }
    const newSection = t('venue.owner.editor.menuManager.newSection', 'Nueva sección');
    const newDish = t('venue.owner.editor.menuManager.newItem', 'Nuevo plato');

    return (
        <div className={`${styles.block} ${styles.sectionsBlock}`}>
            <h3 className={styles.subheading}>
                {t('venue.owner.editor.menuManager.sectionsTitle', 'Platos de la carta')}
            </h3>
            <p className={styles.intro}>
                {t(
                    'venue.owner.editor.menuManager.sectionsHint',
                    'Los platos se agrupan en secciones, como Entradas, Principales o Postres.'
                )}
            </p>
            {menu.sections.some((section) => section.items.length > 0) &&
                translateButton(t('venueMenuAi.menu'), menuCandidates)}
            {ai.busy && <p role="status">{t('venueMenuAi.loading')}</p>}
            {ai.message && <p role="status">{ai.message}</p>}
            {canPropose && ai.remaining.length > 0 && (
                <>
                    <p role="status">
                        {t('venueMenuAi.operationCap', undefined, {
                            max: VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION
                        })}
                    </p>
                    {translateButton(t('venueMenuAi.remaining'), ai.remaining)}
                </>
            )}

            <Repeater
                locale={locale}
                label={t('venue.owner.editor.menuManager.sectionsTitle', 'Platos de la carta')}
                items={menu.sections}
                // Index-keyed on purpose: a draft row has no id, and the whole list
                // is re-submitted as a document.
                getKey={(_section, index) => `section-${index}`}
                getItemLabel={(section) => section.name || newSection}
                disabled={readOnly}
                onMove={menu.moveSection}
                onRemove={menu.removeSection}
                // HOS-2429: removing a course drops all its dishes at once.
                getRemoveConfirm={() => ({
                    title: t(
                        'venue.owner.editor.menuManager.removeSectionConfirm.title',
                        'Quitar sección'
                    ),
                    description: t(
                        'venue.owner.editor.menuManager.removeSectionConfirm.message',
                        '¿Quitar esta sección y todos sus platos de la carta?'
                    ),
                    confirmLabel: t(
                        'venue.owner.editor.menuManager.removeSectionConfirm.confirm',
                        'Quitar sección'
                    )
                })}
                onAdd={menu.addSection}
                addLabel={t('venue.owner.editor.menuManager.addSection', 'Agregar sección')}
                renderItem={(section, sectionIndex) => (
                    <>
                        <Field
                            locale={locale}
                            label={t(
                                'venue.owner.editor.menuManager.sectionName',
                                'Nombre de la sección'
                            )}
                        >
                            <TextInput
                                value={section.name}
                                disabled={readOnly}
                                placeholder={t(
                                    'venue.owner.editor.menuManager.sectionNamePlaceholder',
                                    'Entradas, Principales, Postres…'
                                )}
                                onChange={(event) =>
                                    menu.patchSection(sectionIndex, { name: event.target.value })
                                }
                            />
                        </Field>
                        <Field
                            locale={locale}
                            label={t('venue.owner.editor.menuManager.sectionDescription')}
                            optional
                        >
                            <Textarea
                                locale={locale}
                                lang="es"
                                limit={VENUE_MENU_SECTION_DESCRIPTION_MAX_LENGTH}
                                value={section.description}
                                readOnly={readOnly}
                                onChange={(event) => {
                                    const description = event.target.value;
                                    menu.patchSection(
                                        sectionIndex,
                                        description.trim()
                                            ? { description }
                                            : { description, descriptionEn: '', descriptionPt: '' }
                                    );
                                }}
                            />
                        </Field>

                        <VenueMenuTranslationFields
                            nameEn={section.nameEn}
                            namePt={section.namePt}
                            descriptionEn={section.descriptionEn}
                            descriptionPt={section.descriptionPt}
                            hasDescription={Boolean(
                                section.description.trim() ||
                                    section.descriptionEn ||
                                    section.descriptionPt
                            )}
                            locked={menu.isTranslationLocked}
                            locale={locale}
                            planName={translationPlanName}
                            onChange={(patch) => menu.patchSection(sectionIndex, patch)}
                        />
                        {translateButton(
                            t('venueMenuAi.section'),
                            menuTranslationCandidates({ sections: [section] })
                        )}
                        {review({
                            row: section,
                            maxNameLength: 120,
                            onAccept: (patch) => menu.patchSection(sectionIndex, patch)
                        })}

                        <Repeater
                            locale={locale}
                            label={t(
                                'venue.owner.editor.menuManager.itemsOf',
                                'Platos de {{section}}',
                                { section: section.name || newSection }
                            )}
                            items={section.items}
                            getKey={(_item, itemIndex) => `item-${sectionIndex}-${itemIndex}`}
                            getItemLabel={(item) => item.name || newDish}
                            disabled={readOnly}
                            // P-052: a carta is long; dishes open one at a time.
                            collapsible
                            invalidRows={invalidDishes?.[sectionIndex]}
                            getItemSummary={(item) => dishSummary({ item, t })}
                            onMove={(itemIndex, delta) =>
                                menu.moveItem(sectionIndex, itemIndex, delta)
                            }
                            onRemove={(itemIndex) => menu.removeItem(sectionIndex, itemIndex)}
                            // HOS-2429: same confirmation for a single dish.
                            getRemoveConfirm={() => ({
                                title: t(
                                    'venue.owner.editor.menuManager.removeItemConfirm.title',
                                    'Quitar plato'
                                ),
                                description: t(
                                    'venue.owner.editor.menuManager.removeItemConfirm.message',
                                    '¿Quitar este plato de la carta?'
                                ),
                                confirmLabel: t(
                                    'venue.owner.editor.menuManager.removeItemConfirm.confirm',
                                    'Quitar plato'
                                )
                            })}
                            onAdd={() => menu.addItem(sectionIndex)}
                            addLabel={t('venue.owner.editor.menuManager.addItem', 'Agregar plato')}
                            renderItem={(item, itemIndex) => (
                                <>
                                    <VenueMenuDishFields
                                        t={t}
                                        locale={locale}
                                        item={item}
                                        readOnly={readOnly}
                                        busy={busy}
                                        isPhotoLocked={menu.isPhotoLocked}
                                        isTranslationLocked={menu.isTranslationLocked}
                                        translationPlanName={translationPlanName}
                                        onPatch={(patch) =>
                                            menu.patchItem(sectionIndex, itemIndex, patch)
                                        }
                                        onUploadPhoto={(file) => {
                                            void menu.uploadItemPhoto(
                                                sectionIndex,
                                                itemIndex,
                                                file
                                            );
                                        }}
                                        onRemovePhoto={() =>
                                            menu.removeItemPhoto(sectionIndex, itemIndex)
                                        }
                                    />
                                    {translateButton(t('venueMenuAi.dish'), [
                                        { row: item, kind: 'dish' }
                                    ])}
                                    {review({
                                        row: item,
                                        maxNameLength: 150,
                                        onAccept: (patch) =>
                                            menu.patchItem(sectionIndex, itemIndex, patch)
                                    })}
                                </>
                            )}
                        />
                    </>
                )}
            />
        </div>
    );
}
