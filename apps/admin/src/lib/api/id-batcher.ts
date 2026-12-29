interface IdBatcherOptions<Value> {
    readonly maxBatch: number;
    readonly load: (input: {
        readonly ids: readonly string[];
    }) => Promise<ReadonlyMap<string, Value>>;
}

/** Coalesces IDs requested in one turn, with no retained data after dispatch. */
export function createIdBatcher<Value>({ maxBatch, load }: IdBatcherOptions<Value>) {
    if (!Number.isSafeInteger(maxBatch) || maxBatch < 1) throw new RangeError('Invalid batch size');

    type Pending = {
        promise: Promise<Value | undefined>;
        resolve: (value: Value | undefined) => void;
        reject: (error: unknown) => void;
    };
    let pending = new Map<string, Pending>();

    async function dispatch(entries: [string, Pending][]) {
        try {
            const values = await load({ ids: entries.map(([id]) => id) });
            for (const [id, request] of entries) request.resolve(values.get(id));
        } catch (error) {
            for (const [, request] of entries) request.reject(error);
        }
    }

    function flush() {
        const entries = [...pending];
        pending = new Map();
        for (let i = 0; i < entries.length; i += maxBatch) {
            void dispatch(entries.slice(i, i + maxBatch));
        }
    }

    return {
        request({ id }: { readonly id: string }): Promise<Value | undefined> {
            const existing = pending.get(id);
            if (existing) return existing.promise;
            if (pending.size === 0) queueMicrotask(flush);

            let resolve!: Pending['resolve'];
            let reject!: Pending['reject'];
            const promise = new Promise<Value | undefined>((onResolve, onReject) => {
                resolve = onResolve;
                reject = onReject;
            });
            pending.set(id, { promise, resolve, reject });
            return promise;
        }
    };
}
