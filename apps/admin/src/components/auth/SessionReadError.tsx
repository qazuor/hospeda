import { AlertCircleIcon } from '@repo/icons';
import { useRouterState } from '@tanstack/react-router';
import { type ReactNode, useEffect, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { sessionReadGate } from '@/lib/session-read-gate';

/** Props for {@link SessionReadError}. */
export interface SessionReadErrorProps {
    /** Reads the session again. */
    readonly onRetry: () => void;
    /** A retry is already running. */
    readonly isRetrying: boolean;
}

/**
 * Full-screen notice for a session that could not be read (HOS-4465). Shows
 * nothing of the panel. It sits above any open dialog and takes pointer events
 * back from it, so «Reintentar» can always be pressed.
 */
export function SessionReadError({ onRetry, isRetrying }: SessionReadErrorProps) {
    const { t } = useTranslations();

    return (
        <div
            role="alert"
            className="pointer-events-auto fixed inset-0 z-[100] flex flex-col items-center justify-center bg-background p-8 text-center"
        >
            <AlertCircleIcon
                className="mb-3 h-8 w-8 text-destructive"
                aria-hidden="true"
            />
            <h1 className="font-heading text-foreground text-xl">
                {t('admin-common.sessionRead.title')}
            </h1>
            <p className="mt-1 text-muted-foreground text-sm">
                {t('admin-common.sessionRead.description')}
            </p>
            <Button
                type="button"
                variant="outline"
                className="mt-4"
                disabled={isRetrying}
                onClick={onRetry}
            >
                {t('admin-common.listStates.retry')}
            </Button>
        </div>
    );
}

/** Props for {@link SessionReadHold}. */
export interface SessionReadHoldProps {
    readonly children: ReactNode;
}

/**
 * Wraps the panel. While a navigation inside the open page is held because the
 * session could not be read, hides the panel without unmounting it, so a form
 * keeps its changes, and shows {@link SessionReadError} instead.
 */
export function SessionReadHold({ children }: SessionReadHoldProps) {
    const { isHeld, isRetrying } = useSyncExternalStore(
        sessionReadGate.subscribe,
        sessionReadGate.getState,
        sessionReadGate.getServerState
    );
    // `resolvedLocation` is the page on screen; `location` already moved on.
    const pathname = useRouterState({
        select: (s) => (s.resolvedLocation ?? s.location).pathname
    });

    useEffect(() => {
        sessionReadGate.setOpenPathname(pathname);
    }, [pathname]);

    useEffect(
        () => () => {
            sessionReadGate.setOpenPathname(null);
            sessionReadGate.release();
        },
        []
    );

    return (
        <>
            <div hidden={isHeld}>{children}</div>
            {isHeld && (
                <SessionReadError
                    onRetry={sessionReadGate.retry}
                    isRetrying={isRetrying}
                />
            )}
        </>
    );
}
