/** Season form of the experience (HOS-1040). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceBookingSettings } from '@/components/experience/ExperienceBookingSettings.client';

const patch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiClient: { patch } }));

function renderSettings() {
    render(
        <ExperienceBookingSettings
            id="exp-42"
            locale="es"
            canEnable
            acceptsReservations={false}
            seasonStart={null}
            seasonEnd={null}
        />
    );
}
const choose = (name: string, value: string) =>
    fireEvent.change(document.querySelector(`select[name="${name}"]`) as HTMLSelectElement, {
        target: { value }
    });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Guardar temporada' }));

beforeEach(() => {
    patch.mockReset().mockResolvedValue({ ok: true, data: {} });
});
afterEach(cleanup);

describe('ExperienceBookingSettings season', () => {
    it.each([
        ['an incomplete season', { startDay: '01', startMonth: '12' }],
        [
            'a day the month lacks',
            { startDay: '31', startMonth: '02', endDay: '01', endMonth: '03' }
        ]
    ])('refuses %s without saving', (_name, values) => {
        renderSettings();
        for (const [name, value] of Object.entries(values)) choose(name, value);

        save();

        expect(screen.getByRole('alert')).toHaveTextContent('Elegí un día y un mes válidos');
        expect(patch).not.toHaveBeenCalled();
    });

    it('saves a valid season that wraps the year', async () => {
        renderSettings();
        choose('startDay', '01');
        choose('startMonth', '12');
        choose('endDay', '31');
        choose('endMonth', '03');

        save();

        expect(await screen.findByText('Temporada guardada.')).toBeInTheDocument();
        expect(patch).toHaveBeenCalledTimes(1);
        expect(patch).toHaveBeenCalledWith({
            path: '/api/v1/protected/experiences/exp-42',
            body: { seasonStart: '12-01', seasonEnd: '03-31' }
        });
    });
});
