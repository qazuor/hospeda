/**
 * Toast provider backed by `sonner`.
 *
 * Mounts the single `<Toaster />` of the panel and keeps the `addToast` API and
 * the `setToastFunction` bridge every screen already uses.
 */

import {
    AlertCircleIcon,
    AlertTriangleIcon,
    CheckCircleIcon,
    CloseIcon,
    InfoIcon
} from '@repo/icons';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo } from 'react';
import { toast as sonnerToast, Toaster, type ToasterProps } from 'sonner';
import { useTranslations } from '@/hooks/use-translations';
import { setToastFunction } from '@/lib/errors';

/** Kind of toast. `default` is a neutral notice. */
export type ToastVariant = 'default' | 'success' | 'error' | 'warning' | 'info';

/** A toast as the screens describe it. */
export type Toast = {
    readonly title?: string;
    readonly message: string;
    readonly variant?: ToastVariant;
    /**
     * Time on screen, for a caller that needs other than the default (5 seconds;
     * 15 for a warning). An explicit value is honoured on purpose, on success
     * toasts too. Errors ignore it: they stay until the user closes them.
     */
    readonly durationMs?: number;
};

/** Value of the toast context. */
export type ToastContextValue = {
    readonly addToast: (toast: Toast) => void;
};

/** Time on screen of a notice that closes by itself. */
const DEFAULT_DURATION_MS = 5000;

/** Warnings ask for more reading time than a plain confirmation. */
const WARNING_DURATION_MS = 15000;

const VARIANT_SHOW = {
    default: sonnerToast,
    success: sonnerToast.success,
    error: sonnerToast.error,
    warning: sonnerToast.warning,
    info: sonnerToast.info
} as const satisfies Record<ToastVariant, unknown>;

const TOAST_ICONS: ToasterProps['icons'] = {
    success: <CheckCircleIcon className="h-5 w-5 text-success" />,
    error: <AlertCircleIcon className="h-5 w-5 text-destructive" />,
    warning: <AlertTriangleIcon className="h-5 w-5 text-warning" />,
    info: <InfoIcon className="h-5 w-5 text-info" />,
    close: <CloseIcon className="h-3 w-3" />
};

/**
 * Colors come from the theme tokens instead of sonner's own palette, so the
 * toasts follow the panel's light and dark themes.
 */
const TOAST_CLASS_NAMES = {
    toast: '!border-border !bg-popover !text-popover-foreground',
    description: '!text-muted-foreground',
    closeButton: '!border-border !bg-popover !text-popover-foreground'
} as const;

/** Keeps the toasts clickable while a modal dialog disables the pointer on the body. */
const TOAST_STYLE = { pointerEvents: 'auto' } as const;

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

/**
 * Hook to show toasts.
 *
 * @returns Toast context with the `addToast` method
 * @throws Error if used outside ToastProvider
 */
export const useToast = (): ToastContextValue => {
    const ctx = useContext(ToastContext);
    if (!ctx) throw new Error('useToast must be used within ToastProvider');
    return ctx;
};

/** Props for {@link ToastProvider}. */
export type ToastProviderProps = {
    readonly children: ReactNode;
};

/** Resolves how long a toast stays on screen. */
function resolveDuration({ variant, durationMs }: Pick<Toast, 'variant' | 'durationMs'>): number {
    if (variant === 'error') return Number.POSITIVE_INFINITY;
    return durationMs || (variant === 'warning' ? WARNING_DURATION_MS : DEFAULT_DURATION_MS);
}

/** Shows a toast; the message is the heading when there is no title. */
function showToast({ title, message, variant = 'default', durationMs }: Toast): void {
    VARIANT_SHOW[variant](title || message, {
        description: title && message ? message : undefined,
        duration: resolveDuration({ variant, durationMs })
    });
}

/** Variants of the non-React bridge, mapped to the ones of the provider. */
const BRIDGE_VARIANT = {
    default: 'default',
    destructive: 'error',
    success: 'success'
} as const satisfies Record<string, ToastVariant>;

/**
 * Provides toasts to the whole panel, both to components (`useToast`) and to
 * the helpers that run outside React (`showErrorToast` and its siblings).
 *
 * @param props - Component props
 */
export const ToastProvider = ({ children }: ToastProviderProps) => {
    const { t } = useTranslations();

    const addToast = useCallback((toast: Toast) => showToast(toast), []);

    useEffect(() => {
        setToastFunction(({ title, description, variant = 'default', duration = 0 }) => {
            showToast({
                title,
                message: description ?? '',
                variant: BRIDGE_VARIANT[variant],
                // The helpers always send their own shorter default.
                durationMs: Math.max(duration, DEFAULT_DURATION_MS)
            });
        });
    }, []);

    const value = useMemo<ToastContextValue>(() => ({ addToast }), [addToast]);

    return (
        <ToastContext.Provider value={value}>
            {children}
            <Toaster
                position="top-right"
                closeButton
                icons={TOAST_ICONS}
                containerAriaLabel={t('admin-common.notifications.title')}
                toastOptions={{
                    closeButtonAriaLabel: t('common.close'),
                    classNames: TOAST_CLASS_NAMES,
                    style: TOAST_STYLE
                }}
            />
        </ToastContext.Provider>
    );
};
