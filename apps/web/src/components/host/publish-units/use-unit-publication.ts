/**
 * @file use-unit-publication.ts
 * @description Publishes a complex or hotel with the units its owner marked (HOS-55). It never sends
 * a list other than the one on the screen: before sending, it reads the units again, and what
 * changed goes back to the owner.
 */

import type { OwnerUnits } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { accommodationEditApi } from '@/lib/api/endpoints-protected';
import type { ApiError } from '@/lib/api/types';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { translateApiError } from '@/lib/api-errors';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import {
    describeIncompleteUnits,
    type FinalUnitPublishRefusal,
    readUnitPublishRefusal
} from '@/lib/publish/unit-publish-refusal';
import {
    arePublishedUnitsMarked,
    carryUnitSelection,
    countUnitRoom,
    hasUnitListChanged,
    type PlanRefusal,
    preselectUnits,
    readUnitPublishOptions,
    type UnitListing,
    type UnitPublishOptions
} from '@/lib/publish/unit-publish-selection';
import { readListingState } from '../editor/units/read-publication-status';
import { resolvePlanUse } from '../editor/units/unit-group-status';
import { mayHaveHappened, mayStillHappen } from '../editor/units/unit-write-outcome';

const NOTICE = 'publish.units.notice';

/** The statuses a listing can be published from. */
const PUBLISHABLE_STATUSES: readonly string[] = ['DRAFT', 'UNPUBLISHED_BY_BILLING'];

/** What the dialog shows. */
export type UnitPublicationView =
    | { readonly kind: 'loading' }
    /** The units could not be read. */
    | { readonly kind: 'loadFailed' }
    | { readonly kind: 'choosing' }
    /** Nobody knows whether it was published. */
    | { readonly kind: 'unconfirmed' }
    /** The listing is no longer waiting to be published. */
    | { readonly kind: 'listingChanged' }
    /** It is published, but not with what was marked here. Without names when they could not be read. */
    | { readonly kind: 'publishedElsewhere'; readonly names: readonly string[] }
    | { readonly kind: 'refused'; readonly refusal: FinalUnitPublishRefusal };

/** Something to tell. The number makes the same text be announced again. */
export interface PublicationNotice {
    readonly id: number;
    readonly text: string;
}

/** Options of {@link useUnitPublication}. */
export interface UseUnitPublicationOptions {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly unitListing: UnitListing;
    /** Whether publishing starts the free trial. */
    readonly startsTrial: boolean;
    readonly t: TranslationFn;
    /** It is published: the caller leaves or reloads the page. */
    readonly onPublished: () => void;
}

/**
 * Keeps the choice of the units and publishes them.
 *
 * @param options - See {@link UseUnitPublicationOptions}.
 */
export function useUnitPublication({
    locale,
    accommodationId,
    unitListing: { words, publicationStatus },
    startsTrial,
    t,
    onPublished
}: UseUnitPublicationOptions) {
    const [view, setView] = useState<UnitPublicationView>({ kind: 'loading' });
    const [options, setOptions] = useState<UnitPublishOptions | null>(null);
    const [chosen, setChosen] = useState<readonly string[]>([]);
    const [notice, setNotice] = useState<PublicationNotice | null>(null);
    const [isBusy, setIsBusy] = useState(false);
    // Two taps can come before the dialog is drawn again: the state alone would let both through.
    const isRunning = useRef(false);
    const isMounted = useRef(true);
    /** Whether the units that started marked are the ones of the last publication. */
    const [isRepublication, setIsRepublication] = useState(false);
    /** The numbers of the last refusal over the plan. */
    const planRefusal = useRef<PlanRefusal | null>(null);

    /** The units of the last request, to recognise them when its answer was lost. */
    const lastSent = useRef<readonly string[]>([]);

    const tell = (text: string): void => {
        setNotice((current) => ({ id: (current?.id ?? 0) + 1, text }));
    };

    /** Makes one thing at a time. When it answers `true` the page is leaving: nothing else runs. */
    async function run(work: () => Promise<boolean>): Promise<void> {
        if (isRunning.current) return;
        isRunning.current = true;
        setIsBusy(true);
        setNotice(null);
        let isLeaving = false;
        try {
            isLeaving = await work();
        } finally {
            if (!isLeaving) {
                isRunning.current = false;
                setIsBusy(false);
            }
        }
    }

    /** The units as they are now: `missing` when the listing is not there any more. */
    async function read(): Promise<OwnerUnits | 'missing' | null> {
        const result = await unitsApi.list({ accommodationId });
        if (result.ok) return result.data;
        return result.error.status === 404 ? 'missing' : null;
    }

    function toOptions(data: OwnerUnits): UnitPublishOptions {
        const units = data.groups.flatMap((group) => group.units);
        return readUnitPublishOptions({
            data,
            ownInUse: resolvePlanUse({ units, publicationStatus }).total,
            startsTrial,
            refusal: planRefusal.current
        });
    }

    /** Shows the units as they are now, keeping what was marked and still can go out. */
    function show(current: UnitPublishOptions): void {
        setOptions(current);
        setChosen((ids) => carryUnitSelection({ chosen: ids, options: current }));
        setView({ kind: 'choosing' });
    }

    const load = (): Promise<void> =>
        run(async () => {
            const data = await read();
            if (!isMounted.current) return false;
            if (!data || data === 'missing') {
                setView({ kind: data ? 'listingChanged' : 'loadFailed' });
                return false;
            }
            const current = toOptions(data);
            setIsRepublication(arePublishedUnitsMarked(current));
            setOptions(current);
            setChosen(preselectUnits({ options: current }));
            setView({ kind: 'choosing' });
            return false;
        });

    // biome-ignore lint/correctness/useExhaustiveDependencies: reads once, when the dialog opens
    useEffect(() => {
        isMounted.current = true;
        void load();
        return () => {
            isMounted.current = false;
        };
    }, []);

    /** Goes back to the list, read again, and tells what happened. */
    async function backToList({ text }: { readonly text: string }): Promise<false> {
        const data = await read();
        if (data === 'missing') {
            setView({ kind: 'listingChanged' });
            return false;
        }
        if (data) show(toOptions(data));
        else setView({ kind: 'choosing' });
        tell(text);
        return false;
    }

    /** The listing is published: it ends well only when the units are the ones marked here. */
    async function settlePublished({
        marked,
        isOurs
    }: {
        readonly marked: readonly string[];
        /** Whether the publication can be of this dialog: then it ends well without the units too. */
        readonly isOurs: boolean;
    }): Promise<boolean> {
        const data = await read();
        const published =
            data && data !== 'missing'
                ? data.groups
                      .flatMap(({ units }) => units)
                      .filter(({ status }) => status === 'PUBLISHED')
                : null;
        const isSame = published
            ? published.length === marked.length && published.every(({ id }) => marked.includes(id))
            : isOurs;
        if (isSame) {
            onPublished();
            return true;
        }
        setView({
            kind: 'publishedElsewhere',
            names: (published ?? []).map(({ name }) => name)
        });
        return false;
    }

    /**
     * Looks at the listing before telling anything about it.
     *
     * @param input.marked - The units that were sent, or about to be
     * @param input.error - The failure that left in doubt whether it was published, if any
     * @param input.text - What to tell when it still waits to be published
     */
    async function lookAtListing({
        marked,
        error = null,
        isOurs = error !== null,
        text
    }: {
        readonly marked: readonly string[];
        readonly error?: ApiError | null;
        readonly isOurs?: boolean;
        readonly text: string;
    }): Promise<boolean> {
        const state = await readListingState({ accommodationId });
        if (state.kind === 'read' && state.status === 'PUBLISHED') {
            return settlePublished({ marked, isOurs });
        }
        if (state.kind === 'missing') {
            setView({ kind: 'listingChanged' });
            return false;
        }
        if (state.kind === 'unread' || (error && mayStillHappen(error))) {
            setView({ kind: 'unconfirmed' });
            return false;
        }
        if (!PUBLISHABLE_STATUSES.includes(state.status)) {
            setView({ kind: 'listingChanged' });
            return false;
        }
        return backToList({ text });
    }

    /** Decides what follows a publication the API did not confirm. */
    async function settle({
        error,
        shown,
        marked
    }: {
        readonly error: ApiError;
        readonly shown: UnitPublishOptions;
        readonly marked: readonly string[];
    }): Promise<boolean> {
        if (mayHaveHappened(error)) {
            return lookAtListing({ marked, error, text: t(`${NOTICE}.notPublished`) });
        }
        const refusal = readUnitPublishRefusal({ error });
        switch (refusal.kind) {
            // The route answers 404 for a listing that no longer waits to be published, too.
            case 'gone':
            case 'stateChanged':
                return lookAtListing({ marked, text: t(`${NOTICE}.changed`) });
            case 'overCap': {
                const answer = await read();
                const data = answer === 'missing' ? null : answer;
                const { max, used } = refusal;
                if (data) planRefusal.current = { max, used, usage: data.usage };
                show(data ? toOptions(data) : { ...shown, plan: { max, used } });
                // With no room left there is nothing to mark: the dialog tells it by itself.
                if (max > used) tell(t(`${NOTICE}.overCap`));
                return false;
            }
            case 'incomplete': {
                const names = new Map(shown.units.map(({ id, name }) => [id, name]));
                const units = describeIncompleteUnits({
                    incomplete: refusal.units,
                    names,
                    locale,
                    t
                });
                return backToList({
                    text: units
                        ? t(`${NOTICE}.incomplete`, undefined, { units })
                        : t(`${NOTICE}.changed`)
                });
            }
            case 'allInRepair':
                return lookAtListing({
                    marked,
                    text: t(`${NOTICE}.allInRepair.${words.gender}`)
                });
            case 'other':
                tell(translateApiError({ error, locale, fallback: t(`${NOTICE}.error`) }));
                return false;
            default:
                setView({ kind: 'refused', refusal });
                return false;
        }
    }

    function publish(): Promise<void> {
        return run(async () => {
            if (!options) return false;
            const marked = options.units.filter(({ id }) => chosen.includes(id));
            if (marked.length === 0) {
                tell(t(`${NOTICE}.chooseOne.${words.gender}`));
                return false;
            }
            if (marked.every(({ outOfService }) => outOfService)) {
                tell(t(`${NOTICE}.allInRepair.${words.gender}`));
                return false;
            }
            const data = await read();
            if (data === 'missing') {
                setView({ kind: 'listingChanged' });
                return false;
            }
            if (!data) {
                tell(t(`${NOTICE}.unread`));
                return false;
            }
            const unitIds = marked.map(({ id }) => id);
            const current = toOptions(data);
            if (hasUnitListChanged({ shown: options, current })) {
                // Another tab, or an earlier request of this dialog, may have published it.
                return lookAtListing({ marked: unitIds, text: t(`${NOTICE}.changed`) });
            }
            // Closed while it was reading: the owner gave up.
            if (!isMounted.current) return false;
            const result = await accommodationEditApi.publish({
                id: accommodationId,
                unitIds
            });
            if (result.ok) {
                onPublished();
                return true;
            }
            lastSent.current = unitIds;
            return settle({ error: result.error, shown: current, marked: unitIds });
        });
    }

    /** Looks again whether it was published. */
    const check = (): Promise<void> =>
        run(async () => {
            const state = await readListingState({ accommodationId });
            if (state.kind === 'unread') {
                tell(t('publish.units.unconfirmed.still'));
                return false;
            }
            return lookAtListing({
                marked: lastSent.current,
                isOurs: true,
                text: t(`${NOTICE}.notPublished`)
            });
        });

    /** Marks a unit, or clears it. It never goes over the plan. */
    function toggle(unitId: string): void {
        if (isRunning.current || !options) return;
        const room = countUnitRoom(options);
        setNotice(null);
        setChosen((ids) => {
            if (ids.includes(unitId)) return ids.filter((id) => id !== unitId);
            return room !== null && ids.length >= room ? ids : [...ids, unitId];
        });
    }

    return { view, options, chosen, isRepublication, notice, isBusy, load, publish, check, toggle };
}

/** What {@link useUnitPublication} gives to the dialog. */
export type UnitPublicationState = ReturnType<typeof useUnitPublication>;
