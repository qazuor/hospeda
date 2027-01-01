import { createLogger } from '@repo/logger';
import type { PendingWorkResponse } from '@repo/schemas';
import type { Actor } from '../../types/index.js';
import type { PendingQueueProvider } from './queue-provider.js';
import { pendingQueueRegistry } from './queue-registry.js';

const QUEUE_TIMEOUT_MS = 1500;
type QueueRow = PendingWorkResponse['queues'][number];

/** Reads independent queues without allowing one source to block or hide another. */
export class PendingWorkService {
    private readonly providers: readonly PendingQueueProvider[];
    private readonly logger: Pick<ReturnType<typeof createLogger>, 'warn'>;

    /** Constructs a reader with an optional registry and logging override. */
    constructor(input?: {
        readonly providers?: readonly PendingQueueProvider[];
        readonly extraProviders?: readonly PendingQueueProvider[];
        readonly logger?: Pick<ReturnType<typeof createLogger>, 'warn'>;
    }) {
        this.providers = [
            ...(input?.providers ?? pendingQueueRegistry),
            ...(input?.extraProviders ?? [])
        ];
        this.logger = input?.logger ?? createLogger('pending-work');
    }

    /** Reads the authorized queues in registry order using a single reference instant. */
    async listForActor(input: {
        readonly actor: Actor;
        readonly now?: Date;
    }): Promise<PendingWorkResponse> {
        const now = input.now ?? new Date();
        const generatedAt = now.toISOString();
        const providers = this.providers.filter(({ requiredPermissions }) =>
            requiredPermissions.every((permission) => input.actor.permissions.includes(permission))
        );

        const queues = await Promise.all(
            providers.map((provider) => this.readQueue({ provider, now, actor: input.actor }))
        );
        return { queues, generatedAt };
    }

    private async readQueue(input: {
        provider: PendingQueueProvider;
        now: Date;
        actor: Actor;
    }): Promise<QueueRow> {
        const { provider, now, actor } = input;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let timedOut = false;
        try {
            const timeout = new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    timedOut = true;
                    reject(new Error('Pending queue timed out'));
                }, QUEUE_TIMEOUT_MS);
            });
            const { count, oldestAt } = await Promise.race([
                provider.read({ now, actor }),
                timeout
            ]);
            return {
                key: provider.key,
                status: 'ok',
                count,
                oldestAt: oldestAt?.toISOString() ?? null
            };
        } catch {
            this.logger.warn({ key: provider.key, timedOut }, 'Pending queue unavailable');
            return { key: provider.key, status: 'unavailable', count: null, oldestAt: null };
        } finally {
            clearTimeout(timer);
        }
    }
}
