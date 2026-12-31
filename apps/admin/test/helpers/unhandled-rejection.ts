import { expect, vi } from 'vitest';

/** Observes unhandled promise rejections through the next event-loop turn. */
export async function expectNoUnhandledRejection(run: () => Promise<void>) {
    const listener = vi.fn();
    process.on('unhandledRejection', listener);
    try {
        await run();
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(listener).not.toHaveBeenCalled();
    } finally {
        process.off('unhandledRejection', listener);
    }
}
