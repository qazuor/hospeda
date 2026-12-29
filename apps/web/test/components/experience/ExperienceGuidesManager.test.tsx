/** The owner's guide team (HOS-1040). */
import { AccommodationSpokenLanguageSchema } from '@repo/schemas';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceGuidesManager } from '@/components/experience/ExperienceGuidesManager.client';

const api = vi.hoisted(() => ({
    list: vi.fn(),
    create: vi.fn(),
    remove: vi.fn()
}));
vi.mock('@/lib/api/experience-guides', () => ({ experienceGuidesApi: api }));

beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open');
    });
    api.list.mockResolvedValue({
        ok: true,
        data: { items: [{ id: 'g1', name: 'Bruno', languages: ['es'], photoUrl: null }] }
    });
    api.create.mockReset().mockResolvedValue({ ok: true, data: {} });
    api.remove.mockReset().mockResolvedValue({ ok: true, data: {} });
});
afterEach(cleanup);

describe('ExperienceGuidesManager', () => {
    it('creates a guide with name and languages', async () => {
        render(<ExperienceGuidesManager locale="es" />);
        await screen.findByText('Bruno');

        fireEvent.click(screen.getByRole('button', { name: 'Agregar guía' }));
        const name = document.querySelector<HTMLInputElement>('input[name="name"]');
        fireEvent.change(name as HTMLInputElement, { target: { value: 'Carla' } });
        fireEvent.click(screen.getAllByRole('checkbox')[0] as HTMLElement);
        fireEvent.click(screen.getByRole('button', { name: 'Guardar guía' }));

        await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
        expect(api.create).toHaveBeenCalledWith({
            body: { name: 'Carla', languages: [AccommodationSpokenLanguageSchema.options[0]] }
        });
    });

    it('deletes a guide after confirming', async () => {
        render(<ExperienceGuidesManager locale="es" />);
        await screen.findByText('Bruno');

        fireEvent.click(screen.getByRole('button', { name: 'Eliminar guía' }));
        const dialog = await screen.findByRole('alertdialog');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar guía' }));

        await waitFor(() => expect(api.remove).toHaveBeenCalledWith({ guideId: 'g1' }));
    });
});
