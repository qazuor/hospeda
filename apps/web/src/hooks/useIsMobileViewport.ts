import { useEffect, useState } from 'react';

/**
 * Mobile breakpoint. Same value the shared `Dialog` sheet CSS and the AI chat
 * widget's stylesheet use (`max-width: 767px`), so the JS switch and the CSS
 * never disagree.
 */
const MOBILE_MEDIA_QUERY = '(max-width: 767px)';

/** Sync the mobile breakpoint after hydration, before the user opens the chat. */
export function useIsMobileViewport(): boolean {
    const [isMobile, setIsMobile] = useState(false);
    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia(MOBILE_MEDIA_QUERY);
        setIsMobile(mq.matches);
        const onChange = (event: MediaQueryListEvent): void => setIsMobile(event.matches);
        mq.addEventListener?.('change', onChange);
        return () => mq.removeEventListener?.('change', onChange);
    }, []);
    return isMobile;
}
