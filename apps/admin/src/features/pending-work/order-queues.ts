import type { PendingQueueKey, PendingWorkResponse } from '@repo/schemas';

/** A validated wire row whose key is supported by this panel. */
export type KnownQueue = PendingWorkResponse['queues'][number] & { readonly key: PendingQueueKey };

type Group = 'money' | 'rest' | 'clear';

function queueAgeRank({ queue }: { readonly queue: KnownQueue }) {
    if (queue.status === 'unavailable') return { rank: Number.NEGATIVE_INFINITY };
    return { rank: queue.oldestAt ? Date.parse(queue.oldestAt) : Number.POSITIVE_INFINITY };
}

/** Groups and orders a snapshot without mutating the input; catalog order breaks ties. */
export function orderQueues({
    queues,
    catalog
}: {
    readonly queues: readonly KnownQueue[];
    readonly catalog: Readonly<Record<PendingQueueKey, { readonly urgency: 'money' | 'rest' }>>;
}) {
    const catalogOrder = Object.keys(catalog);
    const entries = queues.map((queue) => {
        const group: Group = queue.count === 0 ? 'clear' : catalog[queue.key].urgency;
        return { queue, group, ageRank: queueAgeRank({ queue }).rank };
    });
    entries.sort((a, b) => {
        if (a.ageRank !== b.ageRank) return a.ageRank < b.ageRank ? -1 : 1;
        return catalogOrder.indexOf(a.queue.key) - catalogOrder.indexOf(b.queue.key);
    });

    const groups = {
        money: [] as KnownQueue[],
        rest: [] as KnownQueue[],
        clear: [] as KnownQueue[]
    };
    for (const { queue, group } of entries) groups[group].push(queue);
    return groups;
}

const relativeTime = new Intl.RelativeTimeFormat('es-AR', { numeric: 'always' });
const exactTime = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'medium',
    hourCycle: 'h23',
    timeZone: 'America/Argentina/Buenos_Aires'
});
const durationUnits = [
    { unit: 'day', milliseconds: 86_400_000 },
    { unit: 'hour', milliseconds: 3_600_000 },
    { unit: 'minute', milliseconds: 60_000 }
] as const;

/** Formats elapsed time against the snapshot, with an exact Argentine timestamp for the tooltip. */
export function formatQueueAge({
    oldestAt,
    generatedAt
}: {
    readonly oldestAt: string;
    readonly generatedAt: string;
}) {
    const instant = Date.parse(oldestAt);
    const elapsed = Math.max(0, Date.parse(generatedAt) - instant);
    const { unit, milliseconds } = durationUnits.find((item) => elapsed >= item.milliseconds) ?? {
        unit: 'second',
        milliseconds: 1_000
    };
    return {
        label: relativeTime.format(-Math.floor(elapsed / milliseconds), unit),
        title: exactTime.format(instant)
    };
}
