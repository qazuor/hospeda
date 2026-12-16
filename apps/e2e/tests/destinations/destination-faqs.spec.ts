import { expect, test } from '@playwright/test';

test('destination HTML has open key answers and one FAQPage with every unique question', async ({
    request
}) => {
    const response = await request.get('/es/destinos/argentina/litoral/entre-rios/');

    await expect(response).toBeOK();
    const html = await response.text();
    const blocks: ReadonlyArray<{
        '@type'?: string;
        mainEntity?: ReadonlyArray<{ name: string }>;
    }> = Array.from(
        html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g),
        ([, json = '']) => JSON.parse(json)
    );
    const faqPages = blocks.filter((block) => block['@type'] === 'FAQPage');
    const names = faqPages[0]?.mainEntity?.map(({ name }) => name) ?? [];
    const keyBlock =
        html.match(
            /<section\b[^>]*aria-labelledby="destination-key-faqs-title"[^>]*>([\s\S]*?)<\/section>/
        )?.[1] ?? '';

    expect(faqPages).toHaveLength(1);
    expect(names).toHaveLength(4);
    expect(new Set(names).size).toBe(4);
    expect(keyBlock).toContain('¿Qué hacer en Entre Ríos?');
    expect(keyBlock.match(/<dd\b/g)).toHaveLength(3);
    expect(keyBlock).not.toContain('<details');
    expect(html.match(/<details\b[^>]*\bdata-faq-item\b/g)).toHaveLength(4);
});
