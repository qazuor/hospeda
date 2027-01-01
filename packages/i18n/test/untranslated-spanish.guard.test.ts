/**
 * Guard: en/pt values must not be identical to their Spanish (es) value.
 *
 * Existing i18n guards only check STRUCTURE (key parity, placeholders). This
 * one checks CONTENT: a value copied verbatim from `es` into `en` or `pt` is
 * almost always untranslated Spanish (HOS-1317, e.g. `sectionsLabel`).
 *
 * Two escape hatches, both explicit:
 *  - `LEGITIMATE_IDENTICAL`: values that are genuinely the same word in the
 *    target locale (brand names, loanwords). Permanent. Add here only with a
 *    reason; never add a Spanish sentence.
 *  - `untranslated-spanish.baseline.json`: TEMPORARY ratchet of the debt that
 *    existed when the guard landed (HOS-1317). The test fails when a NEW
 *    identical value appears AND when a baseline entry is fixed but not removed,
 *    so the list can only shrink. Fix entries by translating them, then delete
 *    them from the baseline (or regenerate it by running the test with
 *    UPDATE_UNTRANSLATED_BASELINE=1 in the environment).
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES_DIR = path.resolve(__dirname, '../src/locales');
const BASELINE_PATH = path.resolve(__dirname, 'untranslated-spanish.baseline.json');
const TARGET_LOCALES = ['en', 'pt'] as const;
type TargetLocale = (typeof TARGET_LOCALES)[number];

/**
 * Permanent allowlist: value -> locales where an identical value is correct.
 * Brand names and words that are spelled the same in English / Brazilian Portuguese.
 */
const LEGITIMATE_IDENTICAL: Readonly<Record<string, readonly TargetLocale[]>> = {
    // HOS-4020 unit nouns: a closed grammatical-gender token read by code, never shown.
    feminine: ['en', 'pt'],
    masculine: ['en', 'pt'],
    // HOS-4020 unit nouns: same word in English / Brazilian Portuguese.
    bungalow: ['en'],
    bungalows: ['en'],
    casa: ['pt'],
    casas: ['pt'],
    // HOS-4022 what a complex rents out: the same nouns, as option labels.
    Bungalows: ['en'],
    Casas: ['pt'],
    // HOS-4043 unit group form: these words about beds are the same in Brazilian Portuguese.
    'Cama king': ['pt'],
    'Cama queen': ['pt'],
    Camas: ['pt'],
    'Por cama': ['pt'],
    // HOS-4039 price unit of a card: same phrase in Brazilian Portuguese.
    'por cama': ['pt'],
    'Tipo de cama {{number}}': ['pt'],
    'Tipos de cama': ['pt'],
    // HOS-4042 unit finder: same words in Brazilian Portuguese.
    camas: ['pt'],
    '{{count}} alternativa': ['pt'],
    '{{count}} alternativas': ['pt'],
    'Lugar para {{count}}': ['pt'],
    'Para {{guests}}, combinando {{nouns}}': ['pt'],
    // HOS-4045 optional field of the inquiry: «opcional» is the same word in Brazilian Portuguese.
    '{{field}} (opcional)': ['pt'],
    // HOS-4025 unit list buttons: both verbs are the same in Brazilian Portuguese.
    'Editar {{name}}': ['pt'],
    'Publicar {{name}}': ['pt'],
    // HOS-4104 days of the calendar of a complex: same words in Brazilian Portuguese.
    '{{count}} ocupada': ['pt'],
    '{{count}} ocupadas': ['pt'],
    '{{count}} ocupado': ['pt'],
    '{{count}} ocupados': ['pt'],
    // HOS-4103 note of a stay in that calendar: same word in Brazilian Portuguese.
    Nota: ['pt'],
    // HOS-4485 editor section of a complex: same word in Brazilian Portuguese.
    Unidades: ['pt'],
    // HOS-4030 common areas: a loanword, and two phrases spelled the same in Brazilian Portuguese.
    Spa: ['en', 'pt'],
    'Sala de estar': ['pt'],
    'Foto {{number}}': ['pt'],
    // HOS-3217 public stats page and its admin screen: same spelling in Brazilian Portuguese.
    Métrica: ['pt'],
    // Listing page heading: «Sobre» is the same word in Brazilian Portuguese.
    'Sobre {{name}}': ['pt'],
    Métricas: ['pt'],
    // P-440 comparator boolean: "No" is the same word in English.
    No: ['en'],
    // P-438 map sheet button: identical wording in Brazilian Portuguese.
    'Mostrando {{shown}} de {{total}}': ['pt'],
    Mínimo: ['pt'],
    Filtros: ['pt'],
    'aprox.': ['pt'],
    'Visitantes únicos': ['pt'],
    'Últimos 12 meses': ['pt'],
    // HOS-3191 yearly plan Offer name: "anual" is the same word in Brazilian Portuguese.
    '{{plan}} — anual': ['pt'],
    // HOS-3143 checkout promo field: identical spelling in Brazilian Portuguese.
    Aplicar: ['pt'],
    'Aplicando…': ['pt'],
    'Código {{code}}': ['pt'],
    // HOS-2266 «Seguir» / «Seguidores»: the same word in Brazilian Portuguese.
    // HOS-3245 events and destinations: a place name and two phrases that are
    // spelled the same in Brazilian Portuguese.
    'Entre Ríos, Argentina': ['en', 'pt'],
    'Evento gratuito': ['pt'],
    'Ver menos': ['pt'],
    // HOS-2269 change mail label: "Antes:" is the same word in Brazilian Portuguese.
    'Antes:': ['pt'],
    // HOS-2269 editor actions: "Suspender" is the same verb in Brazilian Portuguese.
    'Suspender evento': ['pt'],
    Seguir: ['pt'],
    Seguidores: ['pt'],
    // HOS-2756 menu labels: identical spelling in Brazilian Portuguese.
    Idioma: ['pt'],
    Tema: ['pt'],
    Chat: ['en', 'pt'], // HOS-2651: the same short dock label in all three locales.
    IA: ['pt'], // HOS-2651: Spanish and Portuguese share the same AI abbreviation.
    Email: ['en', 'pt'],
    // HOS-2623 breadcrumb labels: same spelling in Brazilian Portuguese / English.
    'Google Calendar': ['en', 'pt'],
    Sponsors: ['en'],
    Autores: ['pt'],
    Editores: ['pt'],
    Comparar: ['pt'],
    Estado: ['pt'], // HOS-2939: 'status' is spelled the same in Spanish and Portuguese.
    Destinos: ['pt'],
    Eventos: ['pt'],
    Funcionalidades: ['pt'],
    Mapa: ['pt'],
    // HOS-1040 experience departures: spelled the same in Brazilian Portuguese.
    Confirmados: ['pt'],
    Confirmada: ['pt'],
    Programada: ['pt'],
    '{{confirmed}} / {{capacity}} confirmados': ['pt'],
    Idiomas: ['pt'],
    'Cancelar reserva': ['pt'],
    'Reservas de {{name}}': ['pt'],
    'Motivo: {{note}}': ['pt'],
    'Repetir semanalmente': ['pt'],
    'Pedir lugar': ['pt'],
    'Enviar pedido': ['pt'],
    'Pedir lugar: {{date}}': ['pt'],
    'Ver reservas': ['pt'],
    Turistas: ['pt'],
    // HOS-2772 signup summary category: «turista» is the same word in Brazilian Portuguese.
    turista: ['pt'],
    Publicar: ['pt'],
    // HOS-2589 promotion labels: loanwords and same-spelling Portuguese.
    VIP: ['en', 'pt'],
    // HOS-2275 reservation kind: the same word in Brazilian Portuguese.
    Mesa: ['pt'],
    // HOS-2277 / HOS-2278 group and birthday copy: identical spelling in Brazilian Portuguese
    // (two weekday names, the participle «Válido» and the gerund «Confirmando»).
    domingo: ['pt'],
    sábado: ['pt'],
    'Válido: {{days}}': ['pt'],
    'Confirmando...': ['pt'],
    // HOS-2275 hub tool: the same spelling in Brazilian Portuguese.
    Reservas: ['pt'],
    Promo: ['en', 'pt'],
    'Para todos': ['pt'],
    // HOS-2985 What's New section heading and filter chip: identical spelling in Brazilian Portuguese.
    'Para editores': ['pt'],
    Todas: ['pt'],
    // HOS-2626 owner lists: identical spelling in Brazilian Portuguese.
    Publicadas: ['pt'],
    'Ver código QR': ['pt'],
    'Código QR: {{name}}': ['pt'],
    'Ver {{name}}': ['pt'],
    // HOS-2674 AI quota upsell CTA spelled the same in Brazilian Portuguese.
    'Ver {{plan}}': ['pt'],
    'Página {{page}} de {{total}}': ['pt'],
    // HOS-2688 per-listing QR page: identical spelling in Brazilian Portuguese.
    'Código QR': ['pt'],
    'Código QR de {{name}}': ['pt'],
    // HOS-3040 experience type landing title: identical spelling in Brazilian Portuguese.
    'Visitas guiadas': ['pt'],
    // Spelled the same in English / Brazilian Portuguese (HOS-2485 subscription tabs
    // and the add-on purchase steps).
    Plan: ['en'],
    Complementos: ['pt'],
    // HOS-2713 receipts tab and billing-period selector: identical spelling in Brazilian Portuguese.
    Recibos: ['pt'],
    Anual: ['pt'],
    Trimestral: ['pt'],
    // HOS-3058 Mi Cuenta referrals: identical spelling in Brazilian Portuguese.
    '{{count}} meses': ['pt'],
    Aplicado: ['pt'],
    Anulado: ['pt'],
    Recompensado: ['pt'],
    'Meses aplicados': ['pt'],
    Semestral: ['pt'],
    // HOS-2756 listing hub: «Publicada» (publication state) and «Para atender»
    // (the hub's pending block) are correct Brazilian Portuguese as they stand.
    Publicada: ['pt'],
    'Para atender': ['pt'],
    // HOS-2727 billing-period adverbs: identical spelling in Brazilian Portuguese.
    anualmente: ['pt'],
    trimestralmente: ['pt'],
    semestralmente: ['pt'],
    // HOS-2655 cookie inventory: identical spelling in Brazilian Portuguese.
    '5 minutos': ['pt'],
    // HOS-2649 card labels: identical spelling in Brazilian Portuguese.
    'Favoritos: {{count}} de {{max}}': ['pt'],
    'Favoritos ilimitados': ['pt'],
    'Ver local': ['pt'],
    'Promo {{plan}}': ['pt'],
    // Same wording in Brazilian Portuguese (HOS-2627 add-ons section, checkout summary, tourist hero).
    'Complementos de {{vertical}}': ['pt'],
    'Total por período': ['pt'],
    lugar: ['pt'],
    Complemento: ['pt'],
    Destino: ['pt'],
    // Same word in Brazilian Portuguese (HOS-2628 favorites singular card type).
    Evento: ['pt'],
    Confirmar: ['pt'],
    // HOS-2952 Cloudinary usage page: same wording in Brazilian Portuguese; "Normal" is also correct English.
    Normal: ['en', 'pt'],
    'Créditos consumidos': ['pt'],
    '{{used}} de {{limit}} créditos': ['pt'],
    'Último email de alerta': ['pt'],
    // HOS-2685 direct emails: identical spelling in Brazilian Portuguese.
    Enviar: ['pt'],
    Enviado: ['pt'],
    'Enviado por': ['pt'],
    'Enviando...': ['pt'],
    Ver: ['pt'],
    Editar: ['pt'],
    'Página {{page}} de {{totalPages}} · Total: {{total}}': ['pt'],
    WhatsApp: ['en', 'pt'],
    // Correct in both Spanish and Brazilian Portuguese (HOS-2521 contact copy).
    '/hora': ['pt'],
    '/grupo': ['pt'],
    // Bed/beds share the same spelling in Spanish and Brazilian Portuguese.
    '{{count}} cama': ['pt'],
    '{{count}} camas': ['pt'],
    // Same words in Brazilian Portuguese (HOS-2527 listing section tab labels).
    Fotos: ['pt'],
    Comodidades: ['pt'],
    Facebook: ['en', 'pt'],
    Instagram: ['en', 'pt'],
    YouTube: ['en', 'pt'],
    // Brand names of the editor social links (HOS-2497).
    TikTok: ['en', 'pt'],
    LinkedIn: ['en', 'pt'],
    'X (Twitter)': ['en', 'pt'],
    Hospeda: ['en', 'pt'],
    // HOS-2647 Nosotros: the founder's first name, and a word spelled the same in Portuguese.
    Leandro: ['en', 'pt'],
    Termas: ['pt'],
    Hotel: ['en', 'pt'],
    Motel: ['en', 'pt'],
    Premium: ['en', 'pt'],
    Total: ['en', 'pt'],
    Manual: ['en', 'pt'],
    Blog: ['en', 'pt'],
    Videos: ['en'],
    Camping: ['en'],
    Error: ['en'],
    Partner: ['en'],
    Slug: ['en', 'pt'],
    // Spelled the same in Brazilian Portuguese (HOS-2184 AI assistants / consent).
    Copiar: ['pt'],
    Desconectar: ['pt'],
    'Desconectar {{name}}': ['pt'],
    Cancelar: ['pt'],
    // Same word in Brazilian Portuguese (HOS-2432 collection card count label).
    favoritos: ['pt'],
    Permitir: ['pt'],
    'Conectando...': ['pt'],
    'Cancelando...': ['pt'],
    // Same word in Brazilian Portuguese (HOS-2192 location-exception screens).
    Conceder: ['pt'],
    Concedida: ['pt'],
    Motivo: ['pt'],
    Sistema: ['pt'],
    Anterior: ['pt'],
    // Same words in Brazilian Portuguese (HOS-2436 rich-text toolbar and weekday abbreviations).
    Lista: ['pt'],
    'Lista numerada': ['pt'],
    Sáb: ['pt'],
    // Same adjectives in Brazilian Portuguese (HOS-2415 editor nav status).
    Completa: ['pt'],
    // Same words in Brazilian Portuguese (HOS-2496 editor location fields).
    Coordenadas: ['pt'],
    Número: ['pt'],
    Incompleta: ['pt'],
    Dom: ['pt'],
    // Placeholder-only wording that reads the same in Brazilian Portuguese (HOS-2192).
    '{{count}} de {{max}} caracteres': ['pt'],
    // HOS-2565 email previewer audience filter: "Staff" is the owner's term in es and the English word; "Todos" is the same in Brazilian Portuguese.
    Staff: ['en'],
    Todos: ['pt'],
    // HOS-2679 QR tag catalog and table: same spelling in Brazilian Portuguese
    // ("Magenta" also in English); "URL" and "UTM" are loanwords in both.
    Etiquetas: ['pt'],
    Etiquetar: ['pt'],
    'Etiquetas de códigos QR': ['pt'],
    Certificado: ['pt'],
    Azul: ['pt'],
    Verde: ['pt'],
    Rosa: ['pt'],
    Magenta: ['en', 'pt'],
    'URL copiada': ['pt'],
    'Copiar URL de destino': ['pt'],
    'Editar UTM': ['pt'],
    // Same word in Brazilian Portuguese / English (HOS-2413 Mi Cuenta kit: status words, counter, error prefix).
    'Error:': ['en'],
    Abandonada: ['pt'],
    Cancelada: ['pt'],
    Confirmado: ['pt'],
    Pausada: ['pt'],
    Pausado: ['pt'],
    Publicado: ['pt'],
    Vencida: ['pt'],
    Vencido: ['pt'],
    Vigente: ['pt'],
    '{{current}} de {{max}} caracteres': ['pt'],
    'Página anterior': ['pt'],
    'Página {{page}}': ['pt'],
    Descartar: ['pt'],
    'Kit de componentes': ['pt'],
    // Same spelling in Brazilian Portuguese / English (HOS-2119 owner traffic panel).
    Países: ['pt'],
    Dispositivos: ['pt'],
    Notebook: ['pt'],
    Celular: ['pt'],
    Tablet: ['en', 'pt'],
    Período: ['pt'],
    '{{count}} visitante': ['pt'],
    '{{count}} visitantes': ['pt'],
    // HOS-2790: `whoami` is an MCP tool name with no underscore, so the snake_case rule below
    // does not cover it; tool names are never translated.
    whoami: ['en', 'pt'],
    // Same word in Brazilian Portuguese (HOS-2349 assistant activity log).
    Tipo: ['pt'],
    Resultado: ['pt'],
    Consulta: ['pt'],
    // Loanwords used as-is in the admin email previewer (HOS-2519).
    Emails: ['en'],
    Newsletter: ['en', 'pt'],
    Partners: ['en', 'pt'],
    Outbox: ['en', 'pt'],
    Alertas: ['pt'],
    '{{shown}} de {{total}}': ['pt'],
    // Same word in Brazilian Portuguese (HOS-2413 account kit field hint).
    '(opcional)': ['pt'],
    // HOS-3059 referral admin: same spelling in Brazilian Portuguese.
    // Column header «Código» (the referral code).
    Código: ['pt'],
    // Reward / referral status words that are standard Portuguese too (rewarded, refunded).
    // «Aplicado», «Anulado» and «{{count}} meses» are allowlisted by HOS-3058 above.
    Premiado: ['pt'],
    Reembolsado: ['pt'],
    // Optional-reason field label; «Motivo (opcional)» is idiomatic Portuguese.
    'Motivo (opcional)': ['pt'],
    // HOS-3128 comparison matrix labels: same spelling in Brazilian Portuguese, and the
    // duration unit abbreviations are shared by all three locales.
    Atributo: ['pt'],
    Foto: ['pt'],
    'N/D': ['pt'],
    Características: ['pt'],
    Entrada: ['pt'],
    d: ['en', 'pt'],
    h: ['en', 'pt'],
    min: ['en', 'pt'],
    // HOS-3081: once the pt diacritics were restored these are spelled exactly
    // like Spanish in Brazilian Portuguese (the unaccented forms were wrong in
    // both languages, which is what hid them from this guard).
    Título: ['pt'],
    Próximos: ['pt'],
    'Próximos eventos': ['pt'],
    'Destino turístico': ['pt'],
    'Número de reservas': ['pt'],
    'Número de WhatsApp': ['pt'],
    País: ['pt'],
    // HOS-3081: a proper noun, written with its Spanish accent in every locale.
    'Concepción del Uruguay': ['pt'],
    // HOS-55 unit cards: words that are the same in both languages, and a unit of measure.
    '{{count}} m²': ['en', 'pt'],
    '{{count}} queen': ['en', 'pt'],
    '{{count}} king': ['en', 'pt'],
    '{{units}} para {{capacity}}': ['pt'],
    'Comodidades de {{name}}': ['pt'],
    'Foto de {{name}}': ['pt'],
    '{{count}} cama queen': ['pt'],
    '{{count}} camas queen': ['pt'],
    '{{count}} cama king': ['pt'],
    '{{count}} camas king': ['pt'],
    // HOS-55 reception pill: Portuguese writes the hours the same way.
    '24 horas': ['pt'],
    // HOS-55 photo chips: Portuguese writes them the same way.
    'Mostrar fotos de': ['pt'],
    '{{count}} foto': ['pt'],
    '{{count}} fotos': ['pt']
};

/** Flattens a nested JSON object to dot-notation leaf entries. */
function flatten({
    obj,
    prefix = ''
}: {
    obj: Record<string, unknown>;
    prefix?: string;
}): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
        const full = prefix ? `${prefix}.${key}` : key;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            Object.assign(out, flatten({ obj: value as Record<string, unknown>, prefix: full }));
        } else {
            out[full] = value;
        }
    }
    return out;
}

/** Returns sorted `file:key` ids of target values identical to es, minus the permanent allowlist. */
function collectIdentical({ locale }: { locale: TargetLocale }): string[] {
    const found: string[] = [];
    const files = fs.readdirSync(path.join(LOCALES_DIR, 'es')).filter((f) => f.endsWith('.json'));
    for (const file of files) {
        const targetPath = path.join(LOCALES_DIR, locale, file);
        if (!fs.existsSync(targetPath)) continue;
        const es = flatten({
            obj: JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'es', file), 'utf-8'))
        });
        const target = flatten({ obj: JSON.parse(fs.readFileSync(targetPath, 'utf-8')) });
        for (const [key, value] of Object.entries(target)) {
            if (typeof value !== 'string' || es[key] !== value) continue;
            // Placeholders / symbols only: nothing to translate.
            if (!/\p{L}/u.test(value.replace(/\{\{\w+\}\}/g, ''))) continue;
            if (LEGITIMATE_IDENTICAL[value]?.includes(locale)) continue;
            // snake_case identifiers (MCP tool names, HOS-2349) are never translated.
            if (/^[a-z]+(?:_[a-z]+)+$/.test(value)) continue;
            found.push(`${file}:${key}`);
        }
    }
    return found.sort();
}

describe('en/pt values are not untranslated Spanish', () => {
    const current: Record<TargetLocale, string[]> = {
        en: collectIdentical({ locale: 'en' }),
        pt: collectIdentical({ locale: 'pt' })
    };

    if (process.env.UPDATE_UNTRANSLATED_BASELINE === '1') {
        fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(current, null, 2)}\n`);
    }

    const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf-8')) as Record<
        TargetLocale,
        string[]
    >;

    for (const locale of TARGET_LOCALES) {
        it(`${locale}: no new value identical to es (fix by translating it)`, () => {
            const allowed = new Set(baseline[locale]);
            expect(current[locale].filter((id) => !allowed.has(id))).toEqual([]);
        });

        it(`${locale}: baseline has no stale entries (remove translated ones)`, () => {
            const now = new Set(current[locale]);
            expect(baseline[locale].filter((id) => !now.has(id))).toEqual([]);
        });
    }
});
