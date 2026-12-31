/**
 * @file UnitGroupList.client.tsx
 * @description The unit list of a complex or hotel, for its owner (HOS-55): the groups with their
 * status, how much of the plan they use, their order, and the word for the units.
 */

import type { AccommodationFamily, OwnerUnits, UnitNoun } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import { Button } from '@/components/account/ui/Button';
import { DataList } from '@/components/account/ui/DataList';
import { EmptyState } from '@/components/account/ui/EmptyState';
import { ErrorState } from '@/components/account/ui/ErrorState';
import { LinkButton } from '@/components/account/ui/LinkButton';
import type { ApiError } from '@/lib/api/types';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { translateApiError } from '@/lib/api-errors';
import { withLimitAddonOffer } from '@/lib/billing/limit-addon-offer';
import { buildLimitReachedPayloadFromDetails } from '@/lib/billing-limit-error';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import styles from './UnitGroupList.module.css';
import { type MoveDelta, UnitGroupRow } from './UnitGroupRow';
import { UnitNounCard } from './UnitNounCard';
import { UnitUsage } from './UnitUsage';
import { countShownUnits, resolvePlanUse } from './unit-group-status';
import { buildUnitGroupUrl, UNIT_GROUP_PAGES_READY } from './unit-pages';
import { readUnitWords } from './unit-words';

const ROOT = 'accommodation-units.editor';

/** Props of {@link UnitGroupList}. */
export interface UnitGroupListProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly family: Exclude<AccommodationFamily, 'SINGLE'>;
    /** The word of the listing, for the texts shown before the units are read. */
    readonly unitNoun: UnitNoun;
    /** The status of the listing: its units are shown only while it is `PUBLISHED`. */
    readonly publicationStatus: string;
    /** What the server read. `null` when the read failed: the list then offers to try again. */
    readonly initialUnits: OwnerUnits | null;
    /** The owner is in the free trial. */
    readonly isTrial?: boolean;
    /** Whether the pages that add and edit a group exist. */
    readonly hasGroupPages?: boolean;
}

/** The change being saved. One at a time: the order needs every group, as the server has them. */
type PendingChange = { readonly kind: 'order' } | { readonly kind: 'publish'; readonly id: string };

/** Whether the change may have been made in spite of the error. */
function mayHaveHappened({ status }: ApiError): boolean {
    return status === 0 || status >= 500;
}

/**
 * The unit list.
 *
 * @param props - See {@link UnitGroupListProps}.
 */
export function UnitGroupList({
    locale,
    accommodationId,
    family,
    unitNoun: listingNoun,
    publicationStatus,
    initialUnits,
    isTrial = false,
    hasGroupPages = UNIT_GROUP_PAGES_READY
}: UnitGroupListProps) {
    const { t } = createTranslations(locale);
    const [data, setData] = useState(initialUnits);
    const [pending, setPending] = useState<PendingChange | null>(null);
    const [announcement, setAnnouncement] = useState('');
    const listRef = useRef<HTMLDivElement>(null);
    /** What takes the focus once the change is drawn. */
    const focusRef = useRef<string | null>(null);
    // A hotel is always rented by the room, whatever word was stored.
    const unitNoun = family === 'HOTEL' ? 'ROOM' : (data?.unitNoun ?? listingNoun);
    const words = readUnitWords({ unitNoun, t });
    const helpId = sectionHelpId({ vertical: 'accommodation', slug: 'unidades' });
    const title = t(`${ROOT}.list.title.${words.gender}`, undefined, { nouns: words.nouns });
    const subject = { family, unitNoun };

    // Moving a row in the page, or publishing a group, drops the focus of the button that did it.
    // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the list or the change does
    useEffect(() => {
        if (focusRef.current === null) return;
        const selector = focusRef.current;
        focusRef.current = null;
        listRef.current?.querySelector<HTMLElement>(selector)?.focus();
    }, [data?.groups, pending]);

    async function reload(): Promise<OwnerUnits | null> {
        const result = await unitsApi.list({ accommodationId });
        if (!result.ok) return null;
        setData(result.data);
        return result.data;
    }

    if (data === null) {
        return (
            <EditorSection
                locale={locale}
                title={title}
                helpId={helpId}
                subject={subject}
            >
                <ErrorState
                    locale={locale}
                    onRetry={async () => {
                        await reload();
                    }}
                />
            </EditorSection>
        );
    }

    const { groups, plannedUnitCount, usage } = data;
    const units = groups.flatMap((group) => group.units);
    const loaded = units.length;
    const planUse = resolvePlanUse({ units, publicationStatus });

    function showError({
        error,
        fallback
    }: {
        readonly error: ApiError;
        readonly fallback: string;
    }): void {
        addToast({ type: 'error', message: translateApiError({ error, locale, fallback }) });
    }

    async function move({
        index,
        delta
    }: {
        readonly index: number;
        readonly delta: MoveDelta;
    }): Promise<void> {
        const group = groups[index];
        const target = index + delta;
        if (!group || pending || target < 0 || target >= groups.length) return;
        const others = groups.filter(({ id }) => id !== group.id);
        const next = [...others.slice(0, target), group, ...others.slice(target)];
        const groupIds = next.map(({ id }) => id);
        const button = `[data-move="${group.id}:${delta}"]`;
        focusRef.current = button;
        setPending({ kind: 'order' });
        setData((current) => current && { ...current, groups: next });
        const result = await unitsApi.reorderGroups({
            accommodationId,
            groupIds
        });
        let isSaved = result.ok;
        if (!result.ok) {
            focusRef.current = button;
            setData((current) => current && { ...current, groups });
            // A group added or deleted in another tab, or an order that was saved after all.
            const current = await reload();
            isSaved =
                mayHaveHappened(result.error) &&
                current?.groups.map(({ id }) => id).join() === groupIds.join();
            if (!isSaved)
                showError({ error: result.error, fallback: t(`${ROOT}.list.orderError`) });
        }
        if (isSaved) {
            focusRef.current = button;
            setAnnouncement(
                t(`${ROOT}.list.moved`, undefined, {
                    name: group.name,
                    position: target + 1,
                    total: next.length
                })
            );
        }
        setPending(null);
    }

    async function publish({
        groupId,
        unitIds
    }: {
        readonly groupId: string;
        readonly unitIds: readonly string[];
    }): Promise<void> {
        if (pending) return;
        setPending({ kind: 'publish', id: groupId });
        const result = await unitsApi.setVisibility({ accommodationId, publish: unitIds });
        const succeed = () => {
            focusRef.current = `[data-status="${groupId}"]`;
            addToast({ type: 'success', message: t(`${ROOT}.list.published`) });
        };
        if (result.ok) {
            setData((current) => current && { ...current, ...result.data });
            succeed();
        } else if (result.error.status === 403 && result.error.code === 'LIMIT_REACHED') {
            const { details } = result.error;
            const payload = await withLimitAddonOffer({
                payload: buildLimitReachedPayloadFromDetails({ details, locale }),
                details,
                locale
            });
            addToast({
                type: 'error',
                message: payload.message,
                action: payload.action,
                secondaryAction: payload.secondaryAction
            });
        } else {
            const current = await reload();
            const statuses = new Map(
                current?.groups.flatMap((group) =>
                    group.units.map(({ id, status }) => [id, status])
                )
            );
            const wasMade =
                mayHaveHappened(result.error) &&
                unitIds.every((id) => statuses.get(id) === 'PUBLISHED');
            if (wasMade) succeed();
            else showError({ error: result.error, fallback: t(`${ROOT}.list.publishError`) });
        }
        setPending(null);
    }

    const addLabel = t(`${ROOT}.list.add`, undefined, { noun: words.noun });
    const addButton = hasGroupPages ? (
        <LinkButton
            size="lg"
            href={buildUnitGroupUrl({ locale, accommodationId })}
        >
            {addLabel}
        </LinkButton>
    ) : (
        <Button
            size="lg"
            disabled
        >
            {addLabel}
        </Button>
    );
    const identicalHint = t(`${ROOT}.list.identicalHint.${words.gender}`);

    return (
        <div className={styles.root}>
            <EditorSection
                locale={locale}
                title={title}
                description={
                    loaded > 0
                        ? `${t(`${ROOT}.list.total`, undefined, { count: loaded })} ${identicalHint}`
                        : identicalHint
                }
                actions={addButton}
                helpId={helpId}
                subject={subject}
            >
                <div className={styles.content}>
                    {plannedUnitCount !== null && loaded > 0 && loaded < plannedUnitCount ? (
                        <p className={styles.planned}>
                            {t(`${ROOT}.list.planned.${words.gender}`, undefined, {
                                loaded,
                                planned: plannedUnitCount
                            })}
                        </p>
                    ) : null}
                    {groups.length === 0 ? (
                        <EmptyState
                            variant="compact"
                            title={t(`${ROOT}.list.empty.${words.gender}`, undefined, {
                                noun: words.noun
                            })}
                        />
                    ) : (
                        <>
                            <UnitUsage
                                locale={locale}
                                usage={usage}
                                planUse={planUse}
                                gender={words.gender}
                                isTrial={isTrial}
                            />
                            <div ref={listRef}>
                                <DataList label={title}>
                                    {groups.map((group, index) => (
                                        <UnitGroupRow
                                            key={group.id}
                                            locale={locale}
                                            accommodationId={accommodationId}
                                            group={group}
                                            words={words}
                                            publicationStatus={publicationStatus}
                                            repairUsesPlan={planUse.inRepair > 0}
                                            hasGroupPages={hasGroupPages}
                                            isFirst={index === 0}
                                            isLast={index === groups.length - 1}
                                            isBusy={pending !== null}
                                            isPublishing={
                                                pending?.kind === 'publish' &&
                                                pending.id === group.id
                                            }
                                            onMove={(delta) => void move({ index, delta })}
                                            onPublish={(unitIds) =>
                                                void publish({ groupId: group.id, unitIds })
                                            }
                                        />
                                    ))}
                                </DataList>
                            </div>
                        </>
                    )}
                    <p
                        className={styles.visuallyHidden}
                        aria-live="polite"
                    >
                        {announcement}
                    </p>
                </div>
            </EditorSection>
            {family === 'COMPLEX' ? (
                <UnitNounCard
                    locale={locale}
                    accommodationId={accommodationId}
                    unitNoun={unitNoun}
                    count={countShownUnits({ units, publicationStatus })}
                    onSaved={(saved) =>
                        setData((current) => current && { ...current, unitNoun: saved })
                    }
                />
            ) : null}
        </div>
    );
}
