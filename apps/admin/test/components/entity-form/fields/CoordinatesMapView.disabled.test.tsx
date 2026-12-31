/**
 * @file CoordinatesMapView.disabled.test.tsx
 * @description HOS-4569 — a disabled map ignores clicks, and re-enabling it
 * brings the zoom control back.
 */
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CoordinatesMapView } from '@/components/entity-form/fields/CoordinatesMapView';

const leaflet = vi.hoisted(() => {
    const handlers: Record<string, (event: unknown) => void> = {};
    const handler = () => ({ enable: () => {}, disable: () => {} });
    const zoomControl = { remove: vi.fn(), addTo: vi.fn() };
    const map = {
        on: (name: string, fn: (event: unknown) => void) => {
            handlers[name] = fn;
        },
        remove: () => {},
        setView: () => {},
        getZoom: () => 13,
        dragging: handler(),
        touchZoom: handler(),
        doubleClickZoom: handler(),
        scrollWheelZoom: handler(),
        boxZoom: handler(),
        keyboard: handler(),
        zoomControl
    };
    return { handlers, map, zoomControl };
});

vi.mock('leaflet', () => ({
    default: {
        map: () => leaflet.map,
        tileLayer: () => ({ addTo: () => {} }),
        icon: () => ({}),
        marker: () => ({ addTo: () => ({}), on: () => {} })
    }
}));

const PROPS = {
    lat: null,
    lng: null,
    fallbackCenter: { lat: -32.48, lng: -58.23 },
    zoomFilled: 16,
    zoomEmpty: 12,
    tileUrl: 'https://tiles.test/{z}/{x}/{y}.png',
    tileAttribution: 'test'
} as const;

const clickMap = () => leaflet.handlers.click?.({ latlng: { lat: -32.1, lng: -58.1 } });

beforeEach(() => {
    leaflet.zoomControl.remove.mockClear();
    leaflet.zoomControl.addTo.mockClear();
});

describe('CoordinatesMapView — disabled (HOS-4569)', () => {
    it('drops the pin on click while enabled', () => {
        // Arrange
        const onMove = vi.fn();
        render(
            <CoordinatesMapView
                {...PROPS}
                onMove={onMove}
            />
        );

        // Act
        clickMap();

        // Assert
        expect(onMove).toHaveBeenCalledWith(-32.1, -58.1);
    });

    it('ignores a click while disabled', () => {
        const onMove = vi.fn();
        render(
            <CoordinatesMapView
                {...PROPS}
                disabled
                onMove={onMove}
            />
        );

        clickMap();

        expect(onMove).not.toHaveBeenCalled();
    });

    it('follows the flag after mount, both ways', () => {
        const onMove = vi.fn();
        const { rerender } = render(
            <CoordinatesMapView
                {...PROPS}
                onMove={onMove}
            />
        );

        rerender(
            <CoordinatesMapView
                {...PROPS}
                disabled
                onMove={onMove}
            />
        );
        clickMap();
        expect(onMove).not.toHaveBeenCalled();
        expect(leaflet.zoomControl.remove).toHaveBeenCalled();

        leaflet.zoomControl.addTo.mockClear();
        rerender(
            <CoordinatesMapView
                {...PROPS}
                onMove={onMove}
            />
        );
        clickMap();
        expect(onMove).toHaveBeenCalledTimes(1);
        expect(leaflet.zoomControl.addTo).toHaveBeenCalledWith(leaflet.map);
    });
});
