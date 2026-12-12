/**
 * @module data/whats-new
 *
 * Curated What's New / Release Notes entries for the admin panel.
 *
 * ## Authoring conventions
 *
 * - **Order**: entries are sorted **newest-first** by `publishedAt`. Always insert
 *   new entries at the top of the array.
 * - **Archival policy**: remove entries whose `publishedAt` is older than
 *   approximately 6 months. Orphaned `seenIds` stored in user settings are
 *   harmless — the GET endpoint never returns entries that are no longer in this
 *   array, and leftover ids in `seenIds` are silently ignored.
 * - **Images**: do NOT publish an entry with an `image` field unless its origin
 *   is in {@link APPROVED_IMAGE_ORIGINS} (which, as of HOS-964, already includes
 *   `https://res.cloudinary.com` — Hospeda's one media CDN, already allowed by
 *   both apps' CSP `img-src`). A different origin still needs the checklist below.
 *   See SPEC-175 §9 (TBD-2, resolved) and T-016/T-018 for the original ops task.
 * - **`section`** (HOS-2985, required): what the entry is ABOUT, one of
 *   `accommodation | venue | experience | all-owners | partner | provider | editor | traveler`.
 *   It groups the weekly email under headings and drives the badge and filter
 *   chips on `/mi-cuenta/novedades/`. It is independent of `roles`, which keeps
 *   deciding who receives the entry; the one exception is `provider`, which is
 *   decided by data (the recipient owns a live host-trade listing) because a
 *   provider has no role.
 *   TODO(HOS-2986): this is a temporary exception to "roles decides visibility,
 *   section only groups"; HOS-2986 replaces it with a provider role or marker,
 *   or computed audiences. `scripts/check-whats-new-catalog.sh` fails an entry
 *   without a valid `section`.
 * - **ids**: ids are stable — never reuse a retired id. User settings may still
 *   reference it; a collision would silently mark a new entry as already seen.
 * - **`// origin:` comment**: an entry written by the smoke sign-off (HOS-1214
 *   §6.1) carries a `// origin: #NNNN, #NNNN` comment on the line(s) above it,
 *   naming the PRs it was written for. That comment is the ONLY link from an
 *   entry back to the PRs whose novelty decision it records, and it is what
 *   `hops whats-new drop` reads to flip those PRs to `whats-new-none` when the
 *   entry is withdrawn. Removing the comment does not break anything visible —
 *   it just makes the withdrawal unable to say which PRs to correct. Keep it
 *   attached to its entry.
 * - **Editing this file by hand is fine, and nothing overwrites you.** The
 *   date-resolution workflow only ever replaces the literal string
 *   `publishedAt: 'on-promotion'`; every other byte is copied through. Two
 *   consequences worth knowing: writing a REAL date by hand takes that entry
 *   out of the marker's protection and puts it under AC-9 (a past date is
 *   silently destroyed for every new account), and changing an `id` is harmless
 *   while the entry is unpublished — the guard still catches a collision.
 * - **Validation**: `WhatsNewCatalogSchema.parse(...)` runs at module import time.
 *   A malformed entry (e.g. missing required `es` title) will throw immediately
 *   and prevent the API process from serving traffic (AC-16, intended).
 *
 * ## Adding an image-bearing entry with a NEW (non-Cloudinary) CDN origin
 *
 * 1. Decide on the CDN origin (e.g. `https://assets.hospeda.com.ar`).
 * 2. Add the origin string to {@link APPROVED_IMAGE_ORIGINS} below.
 * 3. Update the CSP `img-src` directive in the security middleware or
 *    reverse-proxy config for whichever app(s) render the entry (see SPEC-175 §9).
 * 4. Add the entry with the `image` field populated.
 * 5. The CI test `apps/api/src/data/whats-new/__tests__/image-origin.test.ts`
 *    will fail if the image URL's origin is NOT in {@link APPROVED_IMAGE_ORIGINS}.
 *
 * **Never publish an entry with an `image` whose origin is not in this allowlist.**
 *
 * @see SPEC-175 §6.3, §9
 */
import type { WhatsNewEntry } from '@repo/schemas';
import { WhatsNewEntrySchema } from '@repo/schemas';
import { z } from 'zod';

/**
 * Approved CDN / image origins for What's New entry images (SPEC-175 §9 / T-018).
 *
 * **TBD-2 resolved (HOS-964)**: `https://res.cloudinary.com` is Hospeda's one
 * media CDN — every accommodation/venue/experience photo and every uploaded avatar
 * already goes through it (`@repo/media`'s `getMediaUrl`,
 * `apps/web/src/lib/media.ts`'s `ALLOWED_REMOTE_HOSTS`). It is ALREADY in both
 * apps' CSP `img-src` directive:
 * - `apps/admin/src/lib/csp-helpers.ts` — `https://res.cloudinary.com`
 * - `apps/web/src/lib/middleware-helpers.ts` — via `ALLOWED_REMOTE_HOSTS`
 *
 * So step 3 of the "adding an image-bearing entry" checklist above is already
 * satisfied for this origin — no CSP change needed to publish a Cloudinary
 * image in a What's New entry.
 *
 * ## How to add a DIFFERENT origin
 *
 * 1. Decide on the CDN host (e.g. `'https://assets.hospeda.com.ar'`).
 * 2. Add it to this set.
 * 3. Update the CSP `img-src` directive (security middleware / Coolify header)
 *    for whichever app(s) will render the entry.
 * 4. The CI test `image-origin.test.ts` will now pass for URLs from that origin.
 *
 * Keep this list minimal — add only origins you control and trust.
 */
export const APPROVED_IMAGE_ORIGINS: ReadonlySet<string> = new Set<string>([
    'https://res.cloudinary.com'
]);

/**
 * Ids of What's New entries that have been retired — removed from
 * {@link whatsNewEntries} under the ~6-month archival policy (HOS-1214 F-4).
 *
 * **This ledger is APPEND-ONLY.** Once an id is added here, it must never be
 * reused for a new entry. `seenIds`, stored per-user in the settings JSONB
 * column, is keyed by entry id: reusing a retired id would silently mark a
 * brand-new entry as "already seen" for anyone who had previously dismissed
 * the old one carrying that id. That failure is invisible — the affected
 * user simply never sees the new notification, and nothing in the API
 * response or logs suggests why.
 *
 * `scripts/check-whats-new-catalog.sh` fails the build (and CI, via its step
 * in `ci.yml`'s `guards` job) when a live entry's `id` also appears here.
 *
 * Starts empty. When an entry is archived: move its `id` string into this
 * set, then delete the entry object from {@link whatsNewEntries}. Never
 * remove an id that is already here.
 */
export const RETIRED_WHATS_NEW_IDS: ReadonlySet<string> = new Set<string>([]);

/**
 * Array schema for the curated catalog. Minimum 0 entries (empty is valid).
 * Parsed at module import time — a validation failure aborts API startup.
 */
const WhatsNewCatalogSchema = z.array(WhatsNewEntrySchema).min(0);

/**
 * Curated What's New entries. Validated at API boot via `WhatsNewCatalogSchema.parse`.
 *
 * ## Adding an entry
 *
 * ```ts
 * // Example entry (uncomment and customize):
 * // {
 * //   id: '2026-05-29-cron-history',
 * //   publishedAt: '2026-05-29T00:00:00Z',
 * //   highlight: true,
 * //   section: 'editor',
 * //   title: {
 * //     es: 'Historial de trabajos programados',
 * //     en: 'Cron job history',
 * //     pt: 'Histórico de tarefas'
 * //   },
 * //   body: {
 * //     es: 'Ahora podés ver el historial de ejecuciones de cada cron desde el panel de administración.',
 * //     en: 'You can now view the execution history of each scheduled job from the admin panel.',
 * //     pt: 'Agora você pode ver o histórico de execuções de cada tarefa agendada.'
 * //   },
 * //   roles: ['ADMIN', 'SUPER_ADMIN']
 * // }
 * ```
 */
// HOS-964 follow-up (owner finding, 2026-09-07): a brand-new visit to
// `/mi-cuenta/` lazily writes `baselineAt = now` on first read
// (`getWhatsNew.ts`'s `initWhatsNewBaseline` call), and `computeSeen`
// (`whats-new.helpers.ts`) treats any entry with `publishedAt <= baselineAt`
// as already seen. The four entries below were originally dated in the past
// (Sept 3-5), which meant anyone who had NEVER visited the dashboard before
// this batch shipped would baseline past all four and permanently lose them —
// only accounts with a pre-existing baseline would ever see them. `publishedAt`
// was moved to 2026-09-07 (the actual release day) for that reason, spread
// across distinct hours to preserve the original newest-first ordering (the
// GET handler sorts by `publishedAt` descending). The `id`s were DELIBERATELY
// left unchanged — they are the seen-state key and must stay stable, and they
// still honestly record when each change was made, which is real information
// distinct from when the batch was published. Do not "fix" this mismatch by
// renaming the ids to match `publishedAt`.
export const whatsNewEntries: WhatsNewEntry[] = WhatsNewCatalogSchema.parse([
    // origin: #5178
    {
        id: '2026-12-12-addon-store-safer-withdrawal',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Dar de baja un complemento ya no se confirma por un doble clic',
            en: 'Cancelling an add-on can no longer be confirmed by a double click',
            pt: 'Cancelar um complemento não é mais confirmado por um clique duplo'
        },
        body: {
            es: 'En **Mi suscripción → Complementos**, al tocar «Dar de baja» la confirmación se abre con el foco en «Cancelar», y un doble clic ya no da de baja el complemento sin que lo leas.\n\nAdemás, todo complemento que ya tenés activo aparece en la tienda marcado como «Activo», y el destino elegido nombra la vertical una sola vez (por ejemplo, «Comer y salir · tu suscripción Básico»).',
            en: 'In **My subscription → Add-ons**, when you cancel an add-on, the confirmation opens with the focus on «Cancel», and a double click no longer cancels the add-on before you read it.\n\nAlso, every add-on you already have shows up in the store marked as «Active», and the chosen destination names the vertical only once (for example, «Dining · your Basic subscription»).',
            pt: 'Em **Minha assinatura → Complementos**, ao cancelar um complemento, a confirmação abre com o foco em «Cancelar», e um clique duplo não cancela mais o complemento sem que você leia.\n\nAlém disso, todo complemento que você já tem aparece na loja marcado como «Ativo», e o destino escolhido nomeia a vertical uma única vez (por exemplo, «Comer e sair · sua assinatura Básica»).'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5179
    {
        id: '2026-12-12-whatsapp-quota-warning-offers-addon',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El aviso del 80% de consultas de WhatsApp ahora te ofrece cómo sumar más',
            en: 'The 80% WhatsApp usage warning now shows you how to get more',
            pt: 'O aviso de 80% das consultas do WhatsApp agora mostra como conseguir mais'
        },
        body: {
            es: 'Cuando usaste el 80% de las consultas de WhatsApp del mes, Hospedín te avisa y te pasa los enlaces para sumar más consultas con un complemento o pasarte a un plan con más, además del enlace a tu panel. Ya no te dice que esperes al mes que viene.\n\nAdemás, cuando Hospedín se presenta, aclara que es el asistente para quienes ya publican en Hospeda: alojamientos, locales de comer y salir, experiencias y otros negocios.',
            en: 'When you have used 80% of your monthly WhatsApp queries, Hospedín warns you and sends links to add more queries with an add-on or move to a plan with more, plus a link to your panel. It no longer tells you to wait until next month.\n\nAlso, when Hospedín introduces itself, it makes clear it is the assistant for those who already publish on Hospeda: accommodations, places to eat and go out, experiences and other businesses.',
            pt: 'Quando você usou 80% das consultas mensais do WhatsApp, o Hospedín avisa e envia os links para somar mais consultas com um complemento ou mudar para um plano com mais, além do link para o seu painel. Ele não diz mais para esperar até o mês que vem.\n\nAlém disso, quando o Hospedín se apresenta, deixa claro que é o assistente para quem já publica no Hospeda: hospedagens, lugares para comer e sair, experiências e outros negócios.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5165
    {
        id: '2026-12-12-whatsapp-link-code-copy-button',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Ahora podés copiar con un botón el código para vincular WhatsApp',
            en: 'You can now copy the WhatsApp link code with a button',
            pt: 'Agora você pode copiar o código de vinculação do WhatsApp com um botão'
        },
        body: {
            es: 'En Mi cuenta ▸ Asistentes de IA, cuando vinculás WhatsApp, el código de vinculación tiene al lado un botón «Copiar». Lo copia al portapapeles y te confirma con «Copiado al portapapeles», así lo pegás en WhatsApp sin errores de tipeo.',
            en: 'In My account ▸ AI assistants, when you link WhatsApp, the link code now has a «Copy» button next to it. It copies the code to your clipboard and confirms with «Copied to clipboard», so you can paste it into WhatsApp without typos.',
            pt: 'Em Minha conta ▸ Assistentes de IA, quando você vincula o WhatsApp, o código de vinculação agora tem ao lado um botão «Copiar». Ele copia o código para a área de transferência e confirma com «Copiado para a área de transferência», para você colar no WhatsApp sem erros de digitação.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5166
    {
        id: '2026-12-12-whatsapp-assistant-delete-and-foreign-listing-replies',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El asistente de WhatsApp te orienta si pedís borrar una ficha y te avisa si consultás una que no es tuya',
            en: 'The WhatsApp assistant guides you when you ask to delete a listing and tells you when you ask about one that is not yours',
            pt: 'O assistente do WhatsApp orienta você quando pede para apagar uma ficha e avisa quando você consulta uma que não é sua'
        },
        body: {
            es: 'Si le pedís al asistente que borre una ficha, te explica que eso se hace desde el panel, te pasa el enlace y te ofrece despublicarla (pausarla) ahí mismo desde el chat.\n\nSi le preguntás por una ficha que no es tuya, te dice con claridad que no la encontró entre las tuyas, en lugar de tratarla como si fuera tuya.',
            en: 'If you ask the assistant to delete a listing, it explains that deleting is done from the panel, gives you the link, and offers to unpublish (pause) it right from the chat.\n\nIf you ask about a listing that is not yours, it plainly tells you it did not find it among yours, instead of treating it as yours.',
            pt: 'Se você pedir ao assistente para apagar uma ficha, ele explica que isso é feito pelo painel, envia o link e se oferece para despublicá-la (pausá-la) direto pelo chat.\n\nSe você perguntar por uma ficha que não é sua, ele diz com clareza que não a encontrou entre as suas, em vez de tratá-la como se fosse sua.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5142
    {
        id: '2026-12-12-addon-store-unified',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Todos los complementos en una sola tienda, con a qué y cómo aplica cada uno',
            en: 'All add-ons in a single store, showing what each one applies to and how',
            pt: 'Todos os complementos em uma única loja, com a que e como cada um se aplica'
        },
        body: {
            es: 'En **Mi suscripción → Complementos** ya no hay una sección por vertical: todos los complementos están juntos, cada uno con su etiqueta de vertical (Alojamiento, Comer y salir, Experiencias) y de alcance (por suscripción o por ficha), y podés filtrarlos por vertical.\n\n**Tus complementos activos** ahora muestra a qué se aplica cada uno, su precio y la fecha de la próxima renovación. Y si hay un solo destino posible para el complemento, se elige solo y te mostramos cuál antes de pagar.',
            en: 'In **My subscription → Add-ons** there is no longer one section per vertical: all add-ons are together, each labelled with its vertical (Accommodation, Eat & go out, Experiences) and scope (per subscription or per listing), and you can filter them by vertical.\n\n**Your active add-ons** now shows what each one applies to, its price and the next renewal date. And when there is only one possible destination for the add-on, it is picked for you and we show you which one before you pay.',
            pt: 'Em **Minha assinatura → Complementos** não há mais uma seção por vertical: todos os complementos estão juntos, cada um com a etiqueta de vertical (Hospedagem, Comer e sair, Experiências) e de alcance (por assinatura ou por ficha), e você pode filtrá-los por vertical.\n\n**Seus complementos ativos** agora mostra a que cada um se aplica, o preço e a data da próxima renovação. E quando há um único destino possível para o complemento, ele é escolhido automaticamente e mostramos qual antes de você pagar.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5025
    {
        id: '2026-12-09-whatsapp-fixed-reply-after-limit',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Si llegás al límite de consultas del asistente de WhatsApp, ahora te responde con los pasos a seguir',
            en: 'If you reach the WhatsApp assistant query limit, it now replies with the next steps',
            pt: 'Se você atingir o limite de consultas do assistente do WhatsApp, ele agora responde com os próximos passos'
        },
        body: {
            es: 'Cuando llegás al límite mensual o de prueba de consultas, el asistente ya no se queda en silencio. Después del aviso de corte, cada mensaje nuevo recibe una respuesta automática fija (como máximo una cada 10 minutos) que te dice que se alcanzó el límite y te lleva a los Complementos, a los planes de tu vertical y a tu panel.\n\nSi tu número no está vinculado, o tu plan no incluye el asistente, también te contesta con un aviso en lugar de callarse.',
            en: 'When you reach the monthly or trial query limit, the assistant no longer goes silent. After the cut-off notice, every new message gets a fixed automatic reply (at most one every 10 minutes) telling you the limit was reached and linking you to add-ons (Complementos), your vertical’s plans and your panel.\n\nIf your number is not linked, or your plan does not include the assistant, it also answers with a notice instead of staying silent.',
            pt: 'Quando você atinge o limite mensal ou de teste de consultas, o assistente não fica mais em silêncio. Depois do aviso de corte, cada nova mensagem recebe uma resposta automática fixa (no máximo uma a cada 10 minutos) que informa que o limite foi atingido e leva você aos Complementos, aos planos do seu vertical e ao seu painel.\n\nSe o seu número não estiver vinculado, ou o seu plano não incluir o assistente, ele também responde com um aviso em vez de ficar em silêncio.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4705
    {
        id: '2026-11-23-ai-assistants-for-publishers-only',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Los asistentes de IA son para quienes publican en Hospeda',
            en: 'AI assistants are for people who publish on Hospeda',
            pt: 'Os assistentes de IA são para quem publica no Hospeda'
        },
        body: {
            es: 'La sección «Asistentes de IA» de Mi cuenta y la conexión de Claude o ChatGPT con tu cuenta quedan reservadas para las cuentas que publican en Hospeda. Si publicás, seguís conectando y desconectando tus asistentes con normalidad. Una cuenta de viajero ya no ve esa sección y no puede conectar un asistente de IA.',
            en: 'The «AI assistants» section in My account and the connection of Claude or ChatGPT to your account are now reserved for accounts that publish on Hospeda. If you publish, you keep connecting and disconnecting your assistants as usual. A traveller-only account no longer sees that section and cannot connect an AI assistant.',
            pt: 'A seção «Assistentes de IA» de Minha conta e a conexão do Claude ou do ChatGPT com a sua conta ficam reservadas às contas que publicam no Hospeda. Se você publica, continua conectando e desconectando seus assistentes normalmente. Uma conta somente de viajante não vê mais essa seção e não pode conectar um assistente de IA.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5027
    {
        id: '2026-12-09-assistant-explains-limits-and-links',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Si el asistente no puede hacer algo, te explica por qué y te lleva al lugar exacto del panel',
            en: 'When the assistant cannot do something, it explains why and takes you to the exact place in the panel',
            pt: 'Quando o assistente não pode fazer algo, ele explica o motivo e leva você ao lugar exato do painel'
        },
        body: {
            es: 'Si le pedís al asistente de WhatsApp (o a una IA conectada por MCP) algo que no puede hacer desde el chat, como cambiar el nombre de una ficha, las fotos, el plan, los pagos o los precios, te explica que es una decisión de Hospeda, por qué, y te deja el enlace a la sección exacta del panel donde lo hacés vos (si es de tu ficha, a la sección exacta del editor).\n\nTambién te puede decir los precios actuales de los planes de tu vertical, cambiar el nivel de precios de tu local (Económico, Moderado, Elevado, Premium) con una vista previa y Enviar, y avisarte si una ficha está completa para publicarse (fotos, fechas bloqueadas).',
            en: 'If you ask the WhatsApp assistant (or an AI connected through MCP) for something it cannot do from the chat, such as renaming a listing, changing photos, your plan, payments or prices, it explains that it is a Hospeda decision, why, and gives you the link to the exact section of the panel where you do it yourself (for your own listing, the exact section of the editor).\n\nIt can also tell you the current plan prices for your vertical, change your venue’s price level (Económico, Moderado, Elevado, Premium) with a preview and Enviar, and tell you whether a listing is complete for publishing (photos, blocked dates).',
            pt: 'Se você pedir ao assistente do WhatsApp (ou a uma IA conectada por MCP) algo que ele não pode fazer pelo chat, como mudar o nome de uma ficha, as fotos, o plano, os pagamentos ou os preços, ele explica que é uma decisão do Hospeda, o motivo, e deixa o link para a seção exata do painel onde você mesmo faz isso (se for da sua ficha, a seção exata do editor).\n\nEle também pode dizer os preços atuais dos planos do seu vertical, mudar o nível de preços do seu local (Económico, Moderado, Elevado, Premium) com uma prévia e Enviar, e avisar se uma ficha está completa para ser publicada (fotos, datas bloqueadas).'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5048
    {
        id: '2026-12-09-whatsapp-number-already-linked',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Si tu número de WhatsApp ya está vinculado a otra cuenta, podés pedir una revisión',
            en: 'If your WhatsApp number is already linked to another account, you can request a review',
            pt: 'Se o seu número de WhatsApp já estiver vinculado a outra conta, você pode pedir uma revisão'
        },
        body: {
            es: 'Si intentás vincular tu número y ya está vinculado a otra cuenta de Hospeda (por ejemplo, un número que usaste antes), el asistente te avisa sin decirte de qué cuenta se trata y te ofrece el botón «Pedir revisión». El equipo de Hospeda lo revisa: si libera el número, te llega un mensaje de WhatsApp para que mandes un código nuevo desde tu panel; si no, te explica cómo comunicarte con Hospeda. Si tu cuenta ya tiene otro número vinculado, te indica que primero lo desvincules desde tu panel.',
            en: 'If you try to link your number and it is already linked to another Hospeda account (for example, a number you used before), the assistant lets you know without revealing which account it is and offers a «Request review» button. The Hospeda team reviews it: if they free the number, you get a WhatsApp message telling you to send a new code from your panel; if not, it explains how to contact Hospeda. If your account already has another number linked, it tells you to unlink it first from your panel.',
            pt: 'Se você tentar vincular seu número e ele já estiver vinculado a outra conta da Hospeda (por exemplo, um número que você usou antes), o assistente avisa sem dizer de qual conta se trata e oferece o botão «Pedir revisão». A equipe da Hospeda analisa: se liberar o número, você recebe uma mensagem de WhatsApp para enviar um novo código pelo seu painel; se não, explica como entrar em contato com a Hospeda. Se a sua conta já tiver outro número vinculado, o assistente avisa que você deve desvinculá-lo primeiro pelo seu painel.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5041, #5052, #5067, #5078, #5082
    {
        id: '2026-12-09-whatsapp-voice-notes',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El asistente de WhatsApp ahora entiende notas de voz',
            en: 'The WhatsApp assistant now understands voice notes',
            pt: 'O assistente do WhatsApp agora entende notas de voz'
        },
        body: {
            es: 'Ahora podés dictarle: el asistente transcribe tu nota de voz y te responde por texto. Si le pedís por audio que responda la consulta de un huésped, la vista previa dice «Lo transcribí de tu audio: revisalo antes de enviarlo» y te muestra el texto exacto antes de que toques **Enviar**. Las notas de voz que superan el límite de duración se rechazan con un aviso amable, cada nota cuenta como una sola interacción y el audio no se guarda.',
            en: 'You can now dictate to it: the assistant transcribes your voice note and answers in text. If you ask by voice note for it to reply to a guest inquiry, the preview says «I transcribed this from your audio: review it before sending» and shows you the exact text before you tap **Send**. Voice notes longer than the limit are politely refused, each voice note counts as a single interaction, and the audio is not stored.',
            pt: 'Agora você pode ditar para ele: o assistente transcreve sua nota de voz e responde por texto. Se você pedir por áudio que ele responda à consulta de um hóspede, a pré-visualização diz «Transcrevi do seu áudio: revise antes de enviar» e mostra o texto exato antes de você tocar em **Enviar**. Notas de voz que passam do limite de duração são recusadas com um aviso educado, cada nota conta como uma única interação e o áudio não é armazenado.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5040, #5087
    {
        id: '2026-12-09-assistant-summary-by-date-range',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Pedile a tu asistente el resumen del período que quieras',
            en: 'Ask your assistant for the summary of the period you want',
            pt: 'Peça ao seu assistente o resumo do período que quiser'
        },
        body: {
            es: 'Si le preguntás al asistente (WhatsApp o MCP) «cómo me fue los últimos 15 días» o «resumen del mes pasado», ahora te devuelve el resumen de exactamente ese rango: los últimos N días hasta 90, este mes o el mes anterior. Siempre te aclara las fechas exactas que cubre.',
            en: 'If you ask the assistant (WhatsApp or MCP) «how did I do in the last 15 days» or «summary of last month», it now returns the summary for exactly that range: the last N days up to 90, this month or the previous month. It always states the exact dates it covers.',
            pt: 'Se você perguntar ao assistente (WhatsApp ou MCP) «como me saí nos últimos 15 dias» ou «resumo do mês passado», ele agora devolve o resumo exatamente desse período: os últimos N dias até 90, este mês ou o mês anterior. Ele sempre informa as datas exatas cobertas.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5045, #5052, #5109
    {
        id: '2026-12-09-assistant-replies-to-reviews',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Respondé las reseñas de tu alojamiento desde WhatsApp o tu asistente de IA',
            en: 'Reply to your accommodation reviews from WhatsApp or your AI assistant',
            pt: 'Responda às avaliações da sua hospedagem pelo WhatsApp ou pelo seu assistente de IA'
        },
        body: {
            es: 'Desde WhatsApp, o desde un asistente de IA conectado por MCP, podés responder una reseña de tu alojamiento. El asistente te muestra una vista previa con el texto exacto y un extracto de la reseña, y publica la respuesta solo cuando tocás «Enviar»; con «Cancelar» se descarta. Las respuestas que frena el filtro de moderación quedan pendientes. También podés pedirle que te liste las reseñas que todavía no respondiste.',
            en: 'From WhatsApp, or from an AI assistant connected through MCP, you can reply to a review of your accommodation. The assistant shows you a preview with the exact text and an excerpt of the review, and publishes the reply only when you tap «Enviar»; «Cancelar» discards it. Replies caught by the moderation filter stay pending. You can also ask it to list the reviews you have not answered yet.',
            pt: 'Pelo WhatsApp, ou por um assistente de IA conectado por MCP, você pode responder a uma avaliação da sua hospedagem. O assistente mostra uma prévia com o texto exato e um trecho da avaliação, e só publica a resposta quando você toca em «Enviar»; «Cancelar» a descarta. As respostas retidas pelo filtro de moderação ficam pendentes. Você também pode pedir que ele liste as avaliações que ainda não foram respondidas.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5039, #5122
    {
        id: '2026-12-09-assistant-lists-promotions',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Consultá tus promociones desde WhatsApp o tu asistente de IA',
            en: 'Check your promotions from WhatsApp or your AI assistant',
            pt: 'Consulte suas promoções pelo WhatsApp ou pelo seu assistente de IA'
        },
        body: {
            es: 'El asistente de WhatsApp y los asistentes de IA conectados por MCP ahora te cuentan qué promociones tenés. Por defecto muestran las activas, y si se lo pedís también las pausadas, las vencidas o todas. De cada una te dicen a qué alojamiento o espacio aplica, la franja horaria semanal si tiene, y te dan un enlace a la sección Promociones. Si la lista es larga, la recorre por páginas.',
            en: 'The WhatsApp assistant and AI assistants connected through MCP now tell you which promotions you have. By default they show the active ones, and if you ask they also show paused, expired or all of them. For each one they say which listing it applies to and the weekly time window if it has one, and give you a link to the Promotions section. If the list is long, it goes through it page by page.',
            pt: 'O assistente do WhatsApp e os assistentes de IA conectados por MCP agora contam quais promoções você tem. Por padrão mostram as ativas e, se você pedir, também as pausadas, as vencidas ou todas. De cada uma dizem a qual anúncio ela se aplica e a faixa de horário semanal, se houver, e dão um link para a seção Promoções. Se a lista for longa, ela é percorrida por páginas.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5137, #4951, #4967
    {
        id: '2026-12-11-whatsapp-hospedin-welcome-and-menu',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Conocé a Hospedín, tu asistente de WhatsApp',
            en: 'Meet Hospedín, your WhatsApp assistant',
            pt: 'Conheça o Hospedín, seu assistente no WhatsApp'
        },
        body: {
            es: 'Ahora podés manejar tus fichas, consultas, reseñas y estadísticas escribiéndole a Hospeda por WhatsApp. Lo vinculás desde «Asistentes de IA» en Mi cuenta, y el panel te muestra cuántas consultas te quedan en el mes. Al vincular tu número, el asistente se presenta como Hospedín y te cuenta qué puede hacer por tu cuenta. Y si escribís «menu», se abre un menú de dos niveles (Mis fichas, Reseñas, Consultas, Promociones, Estadísticas, Mi plan, Beneficios y Ayuda, y después las acciones de cada tema) para que elijas qué hacer sin tener que escribir.',
            en: 'You can now manage your listings, inquiries, reviews and statistics by messaging Hospeda on WhatsApp. You link it from «AI assistants» in My account, and the panel shows how many queries you have left this month. When you link your number, the assistant introduces itself as Hospedín and tells you what it can do for your account. And if you write «menu», a two-level menu opens (My listings, Reviews, Inquiries, Promotions, Statistics, My plan, Benefits and Help, then the actions for each topic) so you can pick what to do without typing.',
            pt: 'Agora você pode gerenciar suas fichas, consultas, avaliações e estatísticas escrevendo para a Hospeda no WhatsApp. Você vincula em «Assistentes de IA» na Minha conta, e o painel mostra quantas consultas ainda restam no mês. Ao vincular o seu número, o assistente se apresenta como Hospedín e conta o que pode fazer pela sua conta. E se você escrever «menu», abre-se um menu de dois níveis (Minhas fichas, Avaliações, Consultas, Promoções, Estatísticas, Meu plano, Benefícios e Ajuda, e depois as ações de cada tema) para você escolher o que fazer sem precisar digitar.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5134
    {
        id: '2026-12-11-whats-new-grouped-by-section',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Las novedades ahora vienen separadas por tipo de aviso',
            en: 'What’s new now comes grouped by type of listing',
            pt: 'As novidades agora vêm separadas por tipo de anúncio'
        },
        body: {
            es: 'El mail semanal de novedades agrupa lo nuevo en secciones como «Para tus alojamientos», «Para tus locales», «Para todos tus avisos» y «Como viajero», así encontrás rápido lo que te toca. En **Mi cuenta → Novedades** cada novedad muestra a qué aplica y podés filtrarlas por sección.',
            en: 'The weekly What’s New email groups updates into sections such as “For your accommodations”, “For your venues”, “For all your listings” and “As a traveler”, so you quickly find what applies to you. In **My account → What’s new** each update shows what it applies to and you can filter them by section.',
            pt: 'O e-mail semanal de novidades agrupa o que há de novo em seções como «Para suas hospedagens», «Para seus locais», «Para todos os seus anúncios» e «Como viajante», para você encontrar rápido o que é seu. Em **Minha conta → Novidades** cada novidade mostra a que se aplica e você pode filtrá-las por seção.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5065, #5125, #5129
    {
        id: '2026-12-10-admin-web-separate-sessions',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'El panel de administración ahora tiene su propia sesión, separada de la web',
            en: 'The admin panel now has its own session, separate from the website',
            pt: 'O painel de administração agora tem sua própria sessão, separada do site'
        },
        body: {
            es: 'Podés estar logueado en el panel con una cuenta y en la web pública con otra, en el mismo navegador, y cerrar sesión en una no te saca de la otra. El panel tiene su propia pantalla de ingreso con email y contraseña; si te olvidás la contraseña, usás la recuperación de la web y volvés al ingreso del panel.',
            en: 'You can be signed in to the admin panel with one account and to the public website with another, in the same browser, and signing out of one does not sign you out of the other. The panel has its own sign-in page with email and password; if you forget your password, you use the website’s recovery and come back to the admin sign-in.',
            pt: 'Você pode estar logado no painel com uma conta e no site público com outra, no mesmo navegador, e sair de uma não tira você da outra. O painel tem sua própria tela de login com e-mail e senha; se você esquecer a senha, usa a recuperação do site e volta para o login do painel.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5114, #5135
    {
        id: '2026-12-11-addon-shows-after-checkout',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El complemento que pagaste aparece apenas volvés de Mercado Pago',
            en: 'The add-on you paid for shows up as soon as you return from Mercado Pago',
            pt: 'O complemento que você pagou aparece assim que você volta do Mercado Pago'
        },
        body: {
            es: 'Cuando volvés de pagar un complemento, **Tus complementos activos** muestra «procesando» mientras Mercado Pago confirma el pago, y el complemento aparece en la lista solo, sin recargar la página.',
            en: 'When you come back from paying for an add-on, **Your active add-ons** shows «processing» while Mercado Pago confirms the payment, and the add-on appears in the list on its own, without reloading the page.',
            pt: 'Quando você volta de pagar um complemento, **Seus complementos ativos** mostra «processando» enquanto o Mercado Pago confirma o pagamento, e o complemento aparece na lista sozinho, sem recarregar a página.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5113
    {
        id: '2026-12-11-experience-whatsapp-taps',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['EXPERIENCE_OWNER'],
        section: 'experience',
        title: {
            es: 'Los toques en el WhatsApp de tus experiencias ahora se cuentan',
            en: 'Taps on your experiences’ WhatsApp are now counted',
            pt: 'Os toques no WhatsApp das suas experiências agora são contados'
        },
        body: {
            es: 'Cuando alguien toca «Escribir por WhatsApp» en la ficha de tu experiencia, el toque aparece como canal en «Contactos y favoritos» de tu panel, junto al teléfono y el sitio web, y también en el asistente de IA.',
            en: 'When someone taps “Write on WhatsApp” on your experience’s page, the tap shows up as a channel in “Contacts and favorites” on your dashboard, next to phone and website, and in the AI assistant too.',
            pt: 'Quando alguém toca em “Escrever pelo WhatsApp” na página da sua experiência, o toque aparece como canal em “Contatos e favoritos” no seu painel, junto com telefone e site, e também no assistente de IA.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5121, #5123, #5124
    {
        id: '2026-12-11-whats-new-newsletter-see-all-link',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El mail de novedades ahora te lleva a todas las novedades',
            en: 'The news email now takes you to all the news',
            pt: 'O e-mail de novidades agora leva você a todas as novidades'
        },
        body: {
            es: 'Al final de cada mail semanal de novedades encontrás «¿Querés ver todas las novedades? Miralas acá», que abre la lista completa en Mi cuenta. Y el primer mail que recibís incluye también las novedades de la semana anterior, para que no te pierdas nada.',
            en: 'At the end of every weekly news email you will find «Want to see all the news? See them here», which opens the full list in My account. Your first email also includes the news from the week before, so you do not miss anything.',
            pt: 'No final de cada e-mail semanal de novidades você encontra «Quer ver todas as novidades? Veja aqui», que abre a lista completa em Minha conta. E o primeiro e-mail que você recebe também inclui as novidades da semana anterior, para você não perder nada.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5119
    {
        id: '2026-12-11-signup-newsletter-checkbox',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Elegir si querés recibir novedades al registrarte es más claro',
            en: 'Choosing whether to get news when you sign up is clearer',
            pt: 'Escolher se quer receber novidades ao se cadastrar ficou mais claro'
        },
        body: {
            es: 'La casilla «Quiero recibir novedades por email» del registro ahora tiene el mismo estilo que el resto del formulario, se marca fácil con el dedo en el celular y ya no se mueve mientras carga la página.',
            en: 'The «I want to receive news by email» checkbox on the sign-up form now matches the rest of the form, is easy to tap on a phone and no longer moves while the page loads.',
            pt: 'A caixa «Quero receber novidades por e-mail» do cadastro agora tem o mesmo estilo do resto do formulário, é fácil de marcar com o dedo no celular e não se move mais enquanto a página carrega.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5120
    {
        id: '2026-12-11-admin-newsletter-template-dynamic-block',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Las plantillas recurrentes del newsletter muestran bien su contenido',
            en: 'Recurring newsletter templates now show their content correctly',
            pt: 'Os modelos recorrentes da newsletter agora mostram seu conteúdo corretamente'
        },
        body: {
            es: 'Al abrir una plantilla recurrente, el bloque dinámico y el tipo de contenido aparecen tal como están guardados, por ejemplo «Novedades». Guardar una versión nueva sin tocar nada ya no cambia el bloque.',
            en: 'When you open a recurring template, the dynamic block and the content type appear exactly as saved, for example «News». Saving a new version without changes no longer alters the block.',
            pt: 'Ao abrir um modelo recorrente, o bloco dinâmico e o tipo de conteúdo aparecem exatamente como foram salvos, por exemplo «Novidades». Salvar uma nova versão sem alterações não muda mais o bloco.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5074
    {
        id: '2026-12-10-weekly-whats-new-newsletter',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las novedades de Hospeda, una vez por semana en tu mail',
            en: 'Hospeda news, once a week in your inbox',
            pt: 'As novidades do Hospeda, uma vez por semana no seu e-mail'
        },
        body: {
            es: 'Cada semana te mandamos por mail las novedades de Hospeda que te sirven. Si no hay nada nuevo, no te escribimos. Podés darte de baja cuando quieras desde el mismo mail o desde Mi cuenta.',
            en: 'Every week we email you the Hospeda news that matter to you. If there is nothing new, we do not write. You can unsubscribe at any time from the email itself or from My account.',
            pt: 'Toda semana enviamos por e-mail as novidades do Hospeda que importam para você. Se não houver nada novo, não escrevemos. Você pode cancelar quando quiser pelo próprio e-mail ou em Minha conta.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5050
    {
        id: '2026-12-10-per-newsletter-unsubscribe',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Dejá de recibir un resumen sin darte de baja de todo',
            en: 'Stop one digest without unsubscribing from everything',
            pt: 'Pare de receber um resumo sem cancelar tudo'
        },
        body: {
            es: 'Cada resumen que te llega por mail trae un link para dejar de recibir solo ese resumen. Los que dejaste de recibir aparecen en Mi cuenta → Newsletter por mail, y desde ahí podés volver a recibirlos.',
            en: 'Every digest we email you has a link to stop receiving just that digest. The ones you stopped are listed in My account → Email newsletter, where you can turn them back on.',
            pt: 'Cada resumo que chega por e-mail traz um link para deixar de receber só esse resumo. Os que você deixou de receber aparecem em Minha conta → Newsletter por e-mail, e de lá você pode voltar a recebê-los.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5092, #5108
    {
        id: '2026-12-10-cloudinary-usage-alert',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Aviso cuando Cloudinary se acerca al tope del plan',
            en: 'An alert when Cloudinary nears the plan limit',
            pt: 'Um aviso quando o Cloudinary se aproxima do limite do plano'
        },
        body: {
            es: 'La nueva página **Uso de Cloudinary** muestra los créditos consumidos, medidos cada hora. Al llegar al 80 % te avisamos por email y en Sentry, una sola vez por día. Si se llega al tope, el runbook explica cómo pausar solo las subidas nuevas de video sin cortar las fotos.',
            en: 'The new **Cloudinary usage** page shows the credits used, measured every hour. At 80 % we alert you by email and in Sentry, at most once a day. If the limit is reached, the runbook explains how to pause only new video uploads without cutting off photos.',
            pt: 'A nova página **Uso do Cloudinary** mostra os créditos consumidos, medidos a cada hora. Ao chegar a 80 % avisamos você por email e no Sentry, uma única vez por dia. Se o limite for atingido, o runbook explica como pausar apenas os novos envios de vídeo sem cortar as fotos.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5075
    {
        id: '2026-12-10-advanced-stats-venues-experiences',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Estadísticas avanzadas para locales y experiencias',
            en: 'Advanced statistics for venues and experiences',
            pt: 'Estatísticas avançadas para locais e experiências'
        },
        body: {
            es: 'En **Contactos y favoritos** ahora podés ver cuántas veces tocaron el teléfono, la web y tus otros canales de contacto, y cuántas personas guardaron tu ficha. Vienen incluidas en el plan Premium de comer y salir y de experiencias, y con Básico o Profesional las podés sumar con el complemento mensual **Estadísticas avanzadas**, para todas tus fichas de esa vertical.',
            en: 'In **Contacts and favorites** you can now see how many times people tapped your phone, website and other contact channels, and how many people saved your listing. They are included in the Premium plan for eat and go out and for experiences, and on Basic or Professional you can add them with the monthly **Advanced statistics** add-on, for all your listings in that vertical.',
            pt: 'Em **Contatos e favoritos** agora você pode ver quantas vezes tocaram no telefone, no site e nos seus outros canais de contato, e quantas pessoas salvaram seu anúncio. Elas vêm incluídas no plano Premium de comer e sair e de experiências, e no Básico ou Profissional você pode adicioná-las com o complemento mensal **Estatísticas avançadas**, para todos os seus anúncios dessa vertical.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5080, #5146
    {
        id: '2026-12-10-listing-header-redesign',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las fichas tienen un encabezado más claro',
            en: 'Listings have a clearer header',
            pt: 'Os anúncios têm um cabeçalho mais claro'
        },
        body: {
            es: 'En alojamientos, comer y salir y experiencias, el nombre ocupa todo el ancho y los botones de guardar, compartir y comparar quedan juntos al lado de la ubicación. En el celular esos botones están siempre a mano en la barra de abajo, y al bajar por la ficha el encabezado se achica a dos líneas: el nombre arriba y el tipo con la ubicación abajo. En los listados, el título también queda visible al bajar.',
            en: 'On accommodation, eat & drink and experience listings, the name takes the full width and the save, share and compare buttons sit together next to the location. On your phone those buttons are always at hand in the bottom bar, and as you scroll the header shrinks to two lines: the name on top, and the type and location below. On listing pages the title also stays visible as you scroll.',
            pt: 'Em acomodações, comer e sair e experiências, o nome ocupa toda a largura e os botões de salvar, compartilhar e comparar ficam juntos ao lado da localização. No celular esses botões estão sempre à mão na barra de baixo, e ao rolar o anúncio o cabeçalho diminui para duas linhas: o nome em cima e o tipo com a localização embaixo. Nas listagens, o título também continua visível ao rolar.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5090, #5096
    {
        id: '2026-12-10-free-tourist-compares-two',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Con tu cuenta gratis ya podés comparar alojamientos',
            en: 'Your free account can now compare accommodations',
            pt: 'Sua conta grátis agora pode comparar acomodações'
        },
        body: {
            es: 'Tocá **Agregar a comparación** en una ficha: con tu cuenta gratis comparás alojamientos lado a lado, con un tope más chico que el de Turista VIP. Si querés sumar más, te contamos cuántos compara Turista VIP y te llevamos a los planes.',
            en: 'Tap **Add to comparison** on a listing: with your free account you compare accommodations side by side, with a smaller cap than Turista VIP. If you want to add more, we tell you how many Turista VIP can compare and take you to the plans.',
            pt: 'Toque em **Adicionar à comparação** em um anúncio: com sua conta grátis você compara acomodações lado a lado, com um limite menor que o do Turista VIP. Se quiser adicionar mais, mostramos quantas o Turista VIP pode comparar e levamos você aos planos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5091
    {
        id: '2026-12-10-db-timeout-probe-crons',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Dos crons manuales para comprobar los cortes de la base de datos',
            en: 'Two manual crons to check the database cut-offs',
            pt: 'Dois crons manuais para verificar os cortes do banco de dados'
        },
        body: {
            es: 'En **Crons** ahora hay dos tareas manuales, `db-timeouts-probe-budget` y `db-timeouts-probe-idle`. Al dispararlas, comprueban que la base corta una consulta que se pasa de su presupuesto y una transacción que queda quieta más de 30 segundos, y muestran el resultado.',
            en: '**Crons** now has two manual jobs, `db-timeouts-probe-budget` and `db-timeouts-probe-idle`. When you trigger them, they check that the database cuts off a query that exceeds its budget and a transaction left idle for more than 30 seconds, and they show the result.',
            pt: 'Em **Crons** agora há duas tarefas manuais, `db-timeouts-probe-budget` e `db-timeouts-probe-idle`. Ao dispará-las, elas verificam que o banco corta uma consulta que excede seu orçamento e uma transação que fica parada por mais de 30 segundos, e mostram o resultado.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5072
    {
        id: '2026-12-10-favorites-stats-only-real-listings',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Tus favoritos ahora cuentan solo guardados reales',
            en: 'Your favorites now count only real saves',
            pt: 'Seus favoritos agora contam só salvamentos reais'
        },
        body: {
            es: 'En **Contactos y favoritos**, solo se suman los guardados de fichas que existen y están publicadas. Guardar una ficha que no existe o no está publicada se rechaza y ya no infla tus estadísticas.',
            en: 'In **Contacts and favorites**, only saves of listings that exist and are published are counted. Saving a listing that does not exist or is not published is rejected and no longer inflates your stats.',
            pt: 'Em **Contatos e favoritos**, só contam os salvamentos de anúncios que existem e estão publicados. Salvar um anúncio que não existe ou não está publicado é rejeitado e não infla mais suas estatísticas.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5073
    {
        id: '2026-12-10-own-video-addon-for-basico',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Sumá tu propio video al alojamiento con el plan Básico',
            en: 'Add your own video to your listing on the Basic plan',
            pt: 'Adicione seu próprio vídeo à hospedagem com o plano Básico'
        },
        body: {
            es: 'Si tenés el plan Básico, en **Complementos** ahora aparece **Video propio para tu alojamiento**. Con ese complemento podés subir tu propio video en MP4 a tu ficha. Los planes Profesional y Premium ya incluyen la subida de video.',
            en: 'If you are on the Basic plan, **Add-ons** now shows **Your own video for your listing**. With that add-on you can upload your own MP4 video to your listing. The Professional and Premium plans already include video upload.',
            pt: 'Se você está no plano Básico, em **Complementos** agora aparece **Vídeo próprio para sua hospedagem**. Com esse complemento você pode enviar seu próprio vídeo em MP4 para o seu anúncio. Os planos Profissional e Premium já incluem o envio de vídeo.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5069
    {
        id: '2026-12-10-owner-stats-selector-no-purged',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El selector de publicaciones ya no muestra fichas eliminadas',
            en: 'The listing selector no longer shows deleted listings',
            pt: 'O seletor de anúncios não mostra mais anúncios excluídos'
        },
        body: {
            es: 'En **Contactos y favoritos**, el selector **Publicación** lista solo tus fichas vigentes, una sola vez cada una. Ya no vas a terminar en un panel todo en cero por elegir una ficha que eliminaste.',
            en: 'In **Contacts and favorites**, the **Listing** selector now lists only your live listings, each one once. You will no longer land on an all-zero panel by picking a listing you deleted.',
            pt: 'Em **Contatos e favoritos**, o seletor **Publicação** lista apenas seus anúncios ativos, cada um uma única vez. Você não vai mais cair em um painel zerado ao escolher um anúncio que excluiu.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5068
    {
        id: '2026-12-10-tourist-vip-card-copy',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'La tarjeta del plan Turista VIP ahora dice lo que realmente suma',
            en: 'The Tourist VIP plan card now says what it actually adds',
            pt: 'O cartão do plano Turista VIP agora diz o que ele realmente acrescenta'
        },
        body: {
            es: 'La tarjeta del plan **Turista VIP** ahora está pensada para quien viaja seguido y quiere todos los beneficios. Contactar al anfitrión por WhatsApp no es parte del VIP: lo puede hacer cualquier viajero que haya iniciado sesión.',
            en: 'The **Tourist VIP** plan card is now aimed at people who travel often and want all the benefits. Contacting the host on WhatsApp is not part of VIP: any signed-in traveller can do it.',
            pt: 'O cartão do plano **Turista VIP** agora é pensado para quem viaja com frequência e quer todos os benefícios. Falar com o anfitrião pelo WhatsApp não faz parte do VIP: qualquer viajante com login pode fazer isso.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4978
    {
        id: '2026-12-07-listing-contact-clicks-and-favorites',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Mirá cuántas veces tocaron tu WhatsApp, teléfono y web',
            en: 'See how many times people tapped your WhatsApp, phone and website',
            pt: 'Veja quantas vezes tocaram no seu WhatsApp, telefone e site'
        },
        body: {
            es: 'En **Mis alojamientos**, el bloque **Contactos y favoritos** muestra cuántas veces tocaron cada medio de contacto de tu ficha y cuántas personas la guardaron en favoritos, por período. Si alguien toca varias veces seguidas, cuenta una. Disponible con las estadísticas avanzadas de tu plan.',
            en: 'In **My accommodations**, the **Contacts and favorites** block shows how many times each contact channel of your listing was tapped and how many people saved it to their favorites, per period. Repeated taps in a row count once. Available with your plan’s advanced statistics.',
            pt: 'Em **Minhas hospedagens**, o bloco **Contatos e favoritos** mostra quantas vezes cada meio de contato do seu anúncio foi tocado e quantas pessoas o salvaram nos favoritos, por período. Vários toques seguidos contam como um. Disponível com as estatísticas avançadas do seu plano.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4966
    {
        id: '2026-12-06-open-receipt-from-email',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Abrí tu recibo desde el mail, sin iniciar sesión',
            en: 'Open your receipt from the email, without signing in',
            pt: 'Abra seu recibo pelo e-mail, sem fazer login'
        },
        body: {
            es: 'El botón **Ver recibo** del mail de pago ahora abre el PDF directo, sin pedirte que inicies sesión. El enlace sirve solo para ese recibo. Tus recibos siguen en **Mi suscripción**.',
            en: 'The **View receipt** button in the payment email now opens the PDF directly, without asking you to sign in. The link works only for that receipt. Your receipts are still in **My subscription**.',
            pt: 'O botão **Ver recibo** do e-mail de pagamento agora abre o PDF direto, sem pedir login. O link serve só para esse recibo. Seus recibos continuam em **Minha assinatura**.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4965
    {
        id: '2026-12-06-clearer-conversation-emails',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los avisos de mensajes ahora dicen quién te escribió y a qué hora',
            en: 'Message emails now say who wrote to you and when',
            pt: 'Os avisos de mensagem agora dizem quem escreveu para você e a que horas'
        },
        body: {
            es: 'Cuando recibís un mail por un mensaje nuevo, ahora nombra a quien escribió y muestra la hora de Argentina. Si pedís el enlace para volver a una consulta, el mail te lleva directo a la conversación.',
            en: 'When you get an email about a new message, it now names who wrote it and shows the time in Argentina. If you ask for the link to get back to an inquiry, the email takes you straight to the conversation.',
            pt: 'Quando você recebe um e-mail por uma mensagem nova, ele agora mostra quem escreveu e o horário da Argentina. Se você pedir o link para voltar a uma consulta, o e-mail leva direto à conversa.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4976
    {
        id: '2026-12-08-upload-your-own-mp4-video',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Subí tu propio video MP4 a tu alojamiento',
            en: 'Upload your own MP4 video to your listing',
            pt: 'Envie seu próprio vídeo MP4 para a sua hospedagem'
        },
        body: {
            es: 'En **Fotos**, la sección **Video propio (MP4)** acepta un video de hasta 60 segundos y 50 MB desde el plan Profesional. Se publica cuando lo aprueba el equipo de Hospeda, y en tu ficha se carga recién cuando el turista le da play.',
            en: 'In **Photos**, the **Own video (MP4)** section accepts a video of up to 60 seconds and 50 MB from the Professional plan. It is published once the Hospeda team approves it, and on your listing it only loads when the tourist presses play.',
            pt: 'Em **Fotos**, a seção **Vídeo próprio (MP4)** aceita um vídeo de até 60 segundos e 50 MB a partir do plano Profissional. Ele é publicado quando a equipe da Hospeda o aprova, e na sua ficha só é carregado quando o turista aperta o play.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4973
    {
        id: '2026-12-07-export-your-calendar-as-ical',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Llevá tu calendario de Hospeda a Airbnb, Booking y Google',
            en: 'Take your Hospeda calendar to Airbnb, Booking and Google',
            pt: 'Leve seu calendário da Hospeda para o Airbnb, o Booking e o Google'
        },
        body: {
            es: 'En **Calendario** → **Conectar calendarios externos** → **Exportar tu calendario**, generá un link iCal y pegalo en Airbnb, Booking o Google Calendar. Los días que bloqueás en Hospeda aparecen ahí como no disponibles. Disponible desde el plan Profesional.',
            en: 'In **Calendar** → **Connect external calendars** → **Export your calendar**, generate an iCal link and paste it into Airbnb, Booking or Google Calendar. The days you block on Hospeda show up there as unavailable. Available from the Professional plan.',
            pt: 'Em **Calendário** → **Conectar calendários externos** → **Exportar seu calendário**, gere um link iCal e cole no Airbnb, no Booking ou no Google Agenda. Os dias que você bloqueia na Hospeda aparecem lá como indisponíveis. Disponível a partir do plano Profissional.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4978
    {
        id: '2026-12-07-provider-contact-attempts-total',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        section: 'provider',
        title: {
            es: 'Mirá cuántos anfitriones te contactaron desde el directorio',
            en: 'See how many hosts contacted you from the directory',
            pt: 'Veja quantos anfitriões entraram em contato com você pelo diretório'
        },
        body: {
            es: 'Si ofrecés servicios en el directorio de proveedores, tu panel de proveedor tiene una pestaña nueva, **Estadísticas**, con cuántas veces otros anfitriones tocaron tu botón de contacto. Solo lo ves vos, y cada anfitrión cuenta una vez por intervalo.',
            en: 'If you offer services in the provider directory, your provider panel has a new tab, **Statistics**, showing how many times other hosts tapped your contact button. Only you can see it, and each host counts once per interval.',
            pt: 'Se você oferece serviços no diretório de fornecedores, seu painel de fornecedor tem uma nova aba, **Estatísticas**, com quantas vezes outros anfitriões tocaram no seu botão de contato. Só você vê, e cada anfitrião conta uma vez por intervalo.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4975
    {
        id: '2026-12-07-whatsapp-for-every-signed-in-traveller',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'WhatsApp del anfitrión para cualquier cuenta',
            en: "The host's WhatsApp for every account",
            pt: 'WhatsApp do anfitrião para qualquer conta'
        },
        body: {
            es: 'Con la sesión iniciada ya podés escribirle por WhatsApp al dueño de alojamientos, locales de comer y salir y experiencias. No hace falta el plan VIP.',
            en: 'When you are signed in you can now message the owner of accommodations, places to eat and go out, and experiences on WhatsApp. No VIP plan needed.',
            pt: 'Com a sessão iniciada, agora você pode mandar mensagem pelo WhatsApp ao dono de hospedagens, lugares para comer e sair e experiências. Não precisa do plano VIP.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5001
    {
        id: '2026-12-07-admin-subscription-refunds-screen',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Asentá desde la suscripción una devolución hecha por fuera',
            en: 'Record an out-of-flow refund from the subscription itself',
            pt: 'Registre a partir da assinatura uma devolução feita por fora'
        },
        body: {
            es: 'La ficha de cada suscripción, también la de un complemento, tiene una pantalla «Reembolsos» que lista sus pagos. Si devolviste uno desde el panel de Mercado Pago, lo asentás ahí mismo, sin esperar a la conciliación de la madrugada, y el barrido ya no abre una marca por ese pago.',
            en: 'Every subscription page, a complement one included, now has a «Reembolsos» screen that lists its payments. If you refunded one from the Mercado Pago panel, you record it right there without waiting for the overnight reconciliation, and the sweep no longer opens a mark for that payment.',
            pt: 'A ficha de cada assinatura, inclusive a de um complemento, tem uma tela «Reembolsos» que lista os pagamentos. Se você devolveu um pelo painel do Mercado Pago, registra ali mesmo, sem esperar a conciliação da madrugada, e a varredura não abre mais uma marca por esse pagamento.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4998
    {
        id: '2026-12-07-revocation-discards-scheduled-plan-change',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Revocar una suscripción también descarta su cambio de plan programado',
            en: 'Revoking a subscription also discards its scheduled plan change',
            pt: 'Revogar uma assinatura também descarta a mudança de plano agendada'
        },
        body: {
            es: 'Cuando revocás una suscripción por derecho de arrepentimiento y tenía un cambio de plan programado, ese cambio se descarta en el mismo acto. Ya no queda un cambio pendiente sobre una suscripción cancelada.',
            en: 'When you revoke a subscription under the right of withdrawal and it had a scheduled plan change, that change is discarded in the same step. A cancelled subscription no longer keeps a pending change.',
            pt: 'Quando você revoga uma assinatura pelo direito de arrependimento e ela tinha uma mudança de plano agendada, essa mudança é descartada no mesmo ato. Uma assinatura cancelada não fica mais com uma mudança pendente.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4992, #4993, #4994, #5002, #4991, #5012
    {
        id: '2026-12-07-whatsapp-assistant-smarter',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El asistente de WhatsApp entiende más y te responde mejor',
            en: 'The WhatsApp assistant understands more and answers better',
            pt: 'O assistente do WhatsApp entende mais e responde melhor'
        },
        body: {
            es: 'Ahora podés preguntarle cuántas consultas de WhatsApp te quedan y cuándo termina la prueba gratis, y te dice el número y la fecha reales, sin cobros inventados, y al final te deja el enlace al panel «Asistentes de IA» de Mi cuenta. Entiende su propio aviso de «40 de 50», te deja cambiar los horarios por WhatsApp con una vista previa para confirmar, y si tenés más de una ficha te pregunta cuál. Sabe si tocaste Enviar o Cancelar, y si contestás «sí» te avisa que toques Enviar.\n\nTe aclara que es un asistente de IA, y podés mandar el código de vinculación dentro de una frase.',
            en: 'You can now ask how many WhatsApp queries you have left and when the free trial ends, and it gives you the real number and date, with no invented charges, and ends with a link to the "AI assistants" panel in My account. It understands its own "40 of 50" notice, lets you change opening hours by WhatsApp with a preview to confirm, and asks which listing when you have more than one. It knows whether you tapped Enviar or Cancelar, and if you reply "yes" it tells you to tap Enviar.\n\nIt states plainly that it is an AI assistant, and you can send the link code inside a sentence.',
            pt: 'Agora você pode perguntar quantas consultas de WhatsApp ainda tem e quando termina o teste grátis, e ele diz o número e a data reais, sem cobranças inventadas, e no final deixa o link para o painel «Assistentes de IA» da Minha conta. Ele entende o próprio aviso de «40 de 50», deixa você mudar os horários pelo WhatsApp com uma prévia para confirmar, e se você tem mais de uma ficha pergunta qual. Ele sabe se você tocou em Enviar ou Cancelar, e se você responder que sim por texto, avisa para tocar em Enviar.\n\nEle deixa claro que é um assistente de IA, e você pode enviar o código de vinculação dentro de uma frase.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4996
    {
        id: '2026-12-07-ai-panel-usage-counter-refresh',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El panel de asistentes de IA actualiza el contador al instante',
            en: 'The AI assistants panel updates the usage counter right away',
            pt: 'O painel de assistentes de IA atualiza o contador na hora'
        },
        body: {
            es: 'Cuando vinculás o desvinculás WhatsApp, el contador de uso del panel de asistentes de IA se actualiza enseguida, sin que tengas que recargar la página.',
            en: 'When you link or unlink WhatsApp, the usage counter in the AI assistants panel updates immediately, with no need to reload the page.',
            pt: 'Quando você vincula ou desvincula o WhatsApp, o contador de uso do painel de assistentes de IA é atualizado imediatamente, sem precisar recarregar a página.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4996
    {
        id: '2026-12-07-venue-publish-from-editor-home',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Publicá tu local desde la home del editor',
            en: 'Publish your venue straight from the editor home',
            pt: 'Publique seu local direto da home do editor'
        },
        body: {
            es: 'Cuando tu ficha en borrador está completa, en la home del editor aparece un botón Publicar debajo del mensaje «Tu ficha tiene todo lo necesario para publicarse». Antes de publicar te pide confirmación.',
            en: 'When your draft listing is complete, a publish button appears on the editor home, below the message "Your listing has everything it needs to be published." It asks for confirmation before publishing.',
            pt: 'Quando seu rascunho está completo, aparece um botão de publicar na home do editor, abaixo da mensagem «Seu anúncio tem tudo o que precisa para ser publicado.» Antes de publicar, ele pede confirmação.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4983
    {
        id: '2026-12-07-admin-revocation-refund-fixes',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Las devoluciones de pagos manuales y las rechazadas por Mercado Pago se ven claras',
            en: 'Refunds of manual payments and refunds rejected by Mercado Pago are now clear',
            pt: 'Os reembolsos de pagamentos manuais e os recusados pelo Mercado Pago ficam claros'
        },
        body: {
            es: 'En la pantalla de revocación de una suscripción, la devolución de un pago manual ya no ofrece «Confirmar y enviar»: explica que se asienta con el formulario de asentar. Y las devoluciones que Mercado Pago rechazó sin que quedara registrado el motivo ahora aparecen con el aviso del rechazo y el formulario para asentarlas.',
            en: 'On a subscription\'s revocation screen, the refund of a manual payment no longer offers "Confirm and send": it explains that it is settled with the settle form. And refunds that Mercado Pago rejected without the reason being recorded now appear with the rejection notice and the form to settle them.',
            pt: 'Na tela de revogação de uma assinatura, o reembolso de um pagamento manual não oferece mais «Confirmar e enviar»: explica que ele é liquidado com o formulário de liquidação. E os reembolsos que o Mercado Pago recusou sem que o motivo ficasse registrado agora aparecem com o aviso da recusa e o formulário para liquidá-los.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4955
    {
        id: '2026-12-06-mcp-whoami-tool',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Tu asistente de IA ya sabe con qué cuenta está conectado',
            en: 'Your AI assistant now knows which account it is connected to',
            pt: 'Seu assistente de IA agora sabe a qual conta está conectado'
        },
        body: {
            es: 'Preguntale a tu asistente de IA conectado a Hospeda «¿con qué cuenta estoy?» y te responde tu nombre, si está en el sitio real o en el de pruebas, y en qué rubros tenés publicaciones. No muestra tu email ni otros datos personales.',
            en: 'Ask your AI assistant connected to Hospeda "which account am I on?" and it tells you your name, whether it is on the live site or the test one, and in which categories you have listings. It does not show your email or other personal data.',
            pt: 'Pergunte ao seu assistente de IA conectado à Hospeda «em qual conta estou?» e ele responde seu nome, se está no site real ou no de testes, e em quais categorias você tem publicações. Ele não mostra seu e-mail nem outros dados pessoais.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4950
    {
        id: '2026-12-06-mcp-help-more-topics',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Respuestas de ayuda más completas en tu asistente de IA',
            en: 'More complete help answers in your AI assistant',
            pt: 'Respostas de ajuda mais completas no seu assistente de IA'
        },
        body: {
            es: 'Cuando le preguntás a tu asistente cómo publicar, ahora también te trae qué hace falta para hacerlo. La ayuda sobre fotos explica que podés ampliar el tope con un pack de fotos o cambiando de plan, y cada enlace a los planes dice de qué rubro es.',
            en: 'When you ask your assistant how to publish, it now also tells you what is needed to do it. The photo help explains that you can raise the limit with a photo pack or by changing plan, and each link to the plans says which category it belongs to.',
            pt: 'Quando você pergunta ao seu assistente como publicar, agora ele também traz o que é preciso para isso. A ajuda sobre fotos explica que você pode ampliar o limite com um pacote de fotos ou mudando de plano, e cada link para os planos diz a que categoria pertence.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4953
    {
        id: '2026-12-06-admin-photos-foreign-listing',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Ya podés agregar fotos a la galería de cualquier comercio o experiencia',
            en: 'You can now add photos to the gallery of any venue or experience',
            pt: 'Agora você pode adicionar fotos à galeria de qualquer comércio ou experiência'
        },
        body: {
            es: 'Desde el admin, agregar una foto a la galería de un comercio o una experiencia de otro dueño ya no da error. La foto queda pendiente de aprobación y no se ve en la ficha pública hasta que la aprueben. Si la subida se rechaza, el aviso explica el motivo.',
            en: 'From the admin, adding a photo to the gallery of a venue or experience owned by someone else no longer fails. The photo stays pending approval and is not shown on the public page until it is approved. If the upload is rejected, the notice explains why.',
            pt: 'No admin, adicionar uma foto à galeria de um comércio ou de uma experiência de outro dono não dá mais erro. A foto fica pendente de aprovação e não aparece na página pública até ser aprovada. Se o envio for recusado, o aviso explica o motivo.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4952
    {
        id: '2026-12-06-admin-confirm-revocation-refunds',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Las devoluciones de una revocación se confirman desde su pantalla',
            en: 'Revocation refunds are confirmed from their own screen',
            pt: 'As devoluções de uma revogação são confirmadas na própria tela'
        },
        body: {
            es: 'En la pantalla de revocación de una suscripción, cada devolución abierta ofrece «Confirmar y enviar», con el mismo diálogo que las devoluciones propuestas. Al asentar o confirmar, la lista se actualiza sola, y las pantallas de devoluciones se ven en tu idioma desde el principio.',
            en: 'On a subscription\'s revocation screen, each open refund offers "Confirm and send", with the same dialog as proposed refunds. When you settle or confirm, the list refreshes by itself, and the refund screens show in your language from the start.',
            pt: 'Na tela de revogação de uma assinatura, cada devolução aberta oferece «Confirmar e enviar», com o mesmo diálogo das devoluções propostas. Ao liquidar ou confirmar, a lista se atualiza sozinha, e as telas de devoluções aparecem no seu idioma desde o início.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4954
    {
        id: '2026-12-06-venue-map-loads-clean',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El mapa de la ficha de un comercio carga sin errores',
            en: 'The venue page map loads without errors',
            pt: 'O mapa da página de um comércio carrega sem erros'
        },
        body: {
            es: 'El mapa de ubicación de las fichas de comercios y experiencias ahora carga de forma más limpia, en el celular y en la computadora.',
            en: 'The location map on venue and experience pages now loads more cleanly, on mobile and on desktop.',
            pt: 'O mapa de localização das páginas de comércios e experiências agora carrega de forma mais limpa, no celular e no computador.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4281, #4286
    {
        id: '2026-11-11-plan-price-change-notice',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Te avisamos por mail antes de que cambie el precio de tu plan',
            en: 'We email you before your plan price changes',
            pt: 'Avisamos você por e-mail antes de o preço do seu plano mudar'
        },
        body: {
            es: 'Cuando el precio de tu plan va a cambiar, te mandamos un mail unos días antes del próximo cobro con el precio actual, el nuevo y la fecha desde la que rige. Si pagás con tarjeta, Mercado Pago también te avisa del cambio de monto.',
            en: 'When your plan price is about to change, we email you a few days before your next charge with the current price, the new one and the date it starts. If you pay by card, Mercado Pago also notifies you of the amount change.',
            pt: 'Quando o preço do seu plano vai mudar, enviamos um e-mail alguns dias antes da próxima cobrança com o preço atual, o novo e a data de início. Se você paga com cartão, o Mercado Pago também avisa sobre a mudança de valor.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4657, #4649, #4663, #4674
    {
        id: '2026-11-21-account-area-redesign',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Mi cuenta estrena diseño en computadora y celular',
            en: 'My account has a new look on desktop and mobile',
            pt: 'Minha conta ganha novo visual no computador e no celular'
        },
        body: {
            es: 'Rediseñamos Mi cuenta: menú lateral y encabezado nuevos, tarjetas y avisos más claros, estados vacíos con una acción principal y una barra «Mi cuenta» fija en el celular. Todas las páginas (inicio, alojamientos, suscripción, consultas, favoritos, perfil y ayuda) comparten ahora el mismo estilo.',
            en: 'We redesigned My account: a new side menu and header, clearer cards and notices, empty states with a main action and a sticky "My account" bar on mobile. Every page (home, listings, subscription, inquiries, favourites, profile and help) now shares the same style.',
            pt: 'Redesenhamos a Minha conta: novo menu lateral e cabeçalho, cartões e avisos mais claros, estados vazios com uma ação principal e uma barra «Minha conta» fixa no celular. Todas as páginas (início, hospedagens, assinatura, consultas, favoritos, perfil e ajuda) agora compartilham o mesmo estilo.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4655, #4661, #4665
    {
        id: '2026-11-21-help-center-in-your-account',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Un centro de ayuda dentro de Mi cuenta',
            en: 'A help centre inside My account',
            pt: 'Uma central de ajuda dentro da Minha conta'
        },
        body: {
            es: 'En Mi cuenta → Ayuda encontrás artículos paso a paso para publicar en Hospeda, con buscador e índice de cada artículo. Además, los botones «?» de Suscripción y Complementos te llevan directo al artículo que explica esa pantalla.',
            en: 'In My account → Help you will find step-by-step articles on publishing on Hospeda, with a search box and a table of contents for each article. The "?" buttons in Subscription and Add-ons also take you straight to the article that explains that screen.',
            pt: 'Em Minha conta → Ajuda você encontra artigos passo a passo para publicar na Hospeda, com busca e índice em cada artigo. Além disso, os botões «?» de Assinatura e Complementos levam direto ao artigo que explica essa tela.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4324
    {
        id: '2026-11-12-partner-installment-card',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['SPONSOR'],
        section: 'partner',
        title: {
            es: 'Tu cuota a pagar, a la vista en tu panel de aliado',
            en: 'Your installment due, visible in your partner panel',
            pt: 'Sua parcela a pagar, à vista no seu painel de parceiro'
        },
        body: {
            es: 'Si pagás tu plan de aliado por transferencia, en Mi cuenta → Aliado ves una tarjeta «Tu cuota a pagar» con el plan, el monto, la fecha de vencimiento y cómo pagarla. También te avisamos por mail cuando se abre una cuota.',
            en: 'If you pay your partner plan by bank transfer, My account → Partner shows an "Installment due" card with the plan, amount, due date and how to pay it. We also email you when an installment opens.',
            pt: 'Se você paga seu plano de parceiro por transferência, em Minha conta → Parceiro aparece um cartão «Parcela a pagar» com o plano, o valor, o vencimento e como pagá-la. Também avisamos por e-mail quando uma parcela é aberta.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4360, #4431, #4797, #4800, #4802, #4809, #4816
    {
        id: '2026-11-14-connect-your-ai-assistant-to-hospeda',
        publishedAt: '2026-12-01T13:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Manejá tus publicaciones desde Claude, ChatGPT o Gemini',
            en: 'Manage your listings from Claude, ChatGPT or Gemini',
            pt: 'Gerencie seus anúncios pelo Claude, ChatGPT ou Gemini'
        },
        body: {
            es: 'Conectá tu asistente de IA con tu cuenta de Hospeda y pedile en el chat que te muestre tus alojamientos, comercios y experiencias, que cambie la descripción, los horarios o los datos de contacto, que pause o reactive una ficha, que te lea las consultas de los huéspedes y que te dé las estadísticas. Para responder una consulta, el asistente te muestra el texto y lo manda recién cuando confirmás. Viene incluido sin costo extra en todos los planes. Los pasos para conectarlo y la lista de asistentes conectados están en Mi cuenta → Asistentes de IA, y desde ahí podés desconectar uno cuando quieras.',
            en: "Connect your AI assistant to your Hospeda account and ask it in the chat to show your accommodations, venues and experiences, change the description, hours or contact details, pause or resume a listing, read your guests' inquiries and give you your stats. To answer an inquiry, the assistant shows you the text and sends it only once you confirm. It is included at no extra cost in every plan. The steps to connect it and the list of connected assistants are in My account → AI assistants, where you can disconnect one at any time.",
            pt: 'Conecte seu assistente de IA à sua conta da Hospeda e peça no chat que mostre suas hospedagens, estabelecimentos e experiências, mude a descrição, os horários ou os dados de contato, pause ou reative um anúncio, leia as consultas dos hóspedes e mostre suas estatísticas. Para responder uma consulta, o assistente mostra o texto e só envia quando você confirma. Está incluído sem custo extra em todos os planos. Os passos para conectá-lo e a lista de assistentes conectados ficam em Minha conta → Assistentes de IA, onde você pode desconectar um quando quiser.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4865, #4875
    {
        id: '2026-11-28-receipt-direct-link-and-branded-pdf',
        publishedAt: '2026-12-01T12:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Tu recibo de pago se abre directo desde el mail',
            en: 'Your payment receipt opens straight from the email',
            pt: 'O seu recibo de pagamento abre direto pelo e-mail'
        },
        body: {
            es: 'El botón «Ver recibo» del mail «Recibimos tu pago» ahora abre el PDF del recibo directamente (te pide iniciar sesión si hace falta). Además, el recibo estrena un diseño con la identidad de Hospeda y todos los datos del pago.',
            en: 'The "View receipt" button in the "We received your payment" email now opens the receipt PDF directly (it asks you to sign in first if needed). The receipt also has a new Hospeda-branded design with all the payment details.',
            pt: 'O botão «Ver recibo» do e-mail «Recebemos o seu pagamento» agora abre o PDF do recibo diretamente (pede para você entrar na conta, se for preciso). Além disso, o recibo ganhou um novo design com a identidade da Hospeda e todos os dados do pagamento.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4867
    {
        id: '2026-11-28-listing-qr-own-page-sticker',
        publishedAt: '2026-12-01T11:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El código QR de tu ficha tiene su propia página y un calco listo para imprimir',
            en: 'Your listing QR code has its own page and a print-ready sticker',
            pt: 'O código QR do seu anúncio tem página própria e um adesivo pronto para imprimir'
        },
        body: {
            es: 'Abrí el menú «⋯» de tu ficha publicada y elegí «Código QR». Ahí ves el código y descargás una hoja A4 con un calco de Hospeda, con el nombre de tu lugar, para recortar y pegar en la puerta o el mostrador. Cuando publicás una ficha por primera vez, te avisamos que ya lo tenés.',
            en: "Open the «⋯» menu on your published listing and choose «QR code». There you see the code and download an A4 sheet with a Hospeda sticker showing your place's name, ready to cut out and stick on the door or counter. When you publish a listing for the first time, we let you know it is ready.",
            pt: 'Abra o menu «⋯» do seu anúncio publicado e escolha «Código QR». Lá você vê o código e baixa uma folha A4 com um adesivo da Hospeda com o nome do seu lugar, para recortar e colar na porta ou no balcão. Quando você publica um anúncio pela primeira vez, avisamos que ele já está pronto.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4817
    {
        id: '2026-11-26-reply-to-reviews',
        publishedAt: '2026-12-01T10:06:04Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Ahora podés responder las reseñas de tu alojamiento',
            en: "You can now reply to your accommodation's reviews",
            pt: 'Agora você pode responder às avaliações do seu alojamento'
        },
        body: {
            es: 'En **Mi cuenta > Reseñas recibidas** ves las reseñas de tus alojamientos y respondés a cada huésped. Podés editar o eliminar tu respuesta, volver a responder y filtrar las reseñas **Sin responder**. Tu respuesta se muestra en la ficha pública. Responder está incluido en los planes de alojamiento que lo ofrecen.',
            en: "In **My account > Received reviews** you see your accommodations' reviews and reply to each guest. You can edit or delete your reply, reply again, and filter the reviews **Unanswered**. Your reply is shown on the public listing. Replying is included in the accommodation plans that offer it.",
            pt: 'Em **Minha conta > Avaliações recebidas** você vê as avaliações dos seus alojamentos e responde a cada hóspede. Você pode editar ou excluir sua resposta, responder de novo e filtrar as avaliações **Sem resposta**. Sua resposta aparece na página pública. Responder está incluído nos planos de alojamento que o oferecem.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4845, #4843, #4837
    {
        id: '2026-11-27-price-alert-target-price',
        publishedAt: '2026-12-01T09:06:04Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Elegí cuándo te avisamos si baja un precio',
            en: 'Choose when we tell you a price drops',
            pt: 'Escolha quando avisamos que um preço baixou'
        },
        body: {
            es: 'Al crear una alerta de precio podés poner un porcentaje de baja o directamente el precio que querés pagar, y ves al instante a qué precio te vamos a avisar. La alerta activa muestra ese umbral. Además, el aviso para guardar favoritos sin cuenta ahora se lee mejor en el celular.',
            en: 'When you create a price alert you can set a percentage drop or simply the price you want to pay, and you instantly see the price at which we will notify you. The active alert shows that threshold. Also, the notice about saving favorites without an account is now easier to read on your phone.',
            pt: 'Ao criar um alerta de preço, você pode definir uma porcentagem de queda ou diretamente o preço que quer pagar, e vê na hora a que preço vamos avisar. O alerta ativo mostra esse limite. Além disso, o aviso para salvar favoritos sem conta agora se lê melhor no celular.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4834
    {
        id: '2026-11-27-host-dashboard-plan-card',
        publishedAt: '2026-12-01T08:06:04Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Tu tablero muestra tu plan y cuándo es tu próximo cobro',
            en: 'Your dashboard now shows your plan and your next charge',
            pt: 'Seu painel agora mostra seu plano e sua próxima cobrança'
        },
        body: {
            es: 'En el tablero de **Mi cuenta** hay una tarjeta **Plan** junto a tus propiedades y mensajes. Te muestra el plan que tenés y el próximo paso, como «Tu próximo cobro es en 4 días», con un link a **Mi suscripción**.',
            en: 'The **My account** dashboard has a **Plan** card next to your properties and messages. It shows your current plan and the next step, such as «Your next charge is in 4 days», with a link to **My subscription**.',
            pt: 'O painel de **Minha conta** tem um cartão **Plano** ao lado das suas propriedades e mensagens. Ele mostra o seu plano atual e o próximo passo, como «Sua próxima cobrança é em 4 dias», com um link para **Minha assinatura**.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4830
    {
        id: '2026-11-27-listing-translations-one-model',
        publishedAt: '2026-12-01T07:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Las traducciones de tu ficha se hacen solas y podés corregirlas',
            en: 'Your listing translations are now automatic, and you can correct them',
            pt: 'As traduções do seu anúncio agora são automáticas, e você pode corrigi-las'
        },
        body: {
            es: 'Cuando guardás un texto en español, lo traducimos al inglés y al portugués. Si corregís una traducción en la sección **Traducciones**, queda como tuya y no se pisa; si después cambiás el español, te avisamos que puede estar desactualizada y podés volver a generarla con **Traducir con IA**. Funciona igual en alojamientos, comercios y experiencias.',
            en: 'When you save a text in Spanish, we translate it into English and Portuguese. If you correct a translation in the **Translations** section, it stays yours and is never overwritten; if you later change the Spanish, we warn you it may be outdated and you can regenerate it with **Translate with AI**. It works the same for accommodations, venues and experiences.',
            pt: 'Quando você salva um texto em espanhol, nós o traduzimos para o inglês e o português. Se você corrigir uma tradução na seção **Traduções**, ela fica sua e nunca é sobrescrita; se depois você mudar o espanhol, avisamos que pode estar desatualizada e você pode gerá-la de novo com **Traduzir com IA**. Funciona igual para hospedagens, estabelecimentos e experiências.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4826
    {
        id: '2026-11-26-listing-detail-actions-and-compare',
        publishedAt: '2026-12-01T06:06:04Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'La ficha tiene acciones más claras y modo comparar',
            en: 'Listings have clearer actions and a compare mode',
            pt: 'A ficha tem ações mais claras e modo comparar'
        },
        body: {
            es: 'En el celular, la barra de acciones muestra el nombre bajo cada ícono, y la tarjeta de precio tiene un botón según el canal (Llamar, Escribir un email o Pedir precio). Las funciones VIP se marcan antes de tocarlas, podés comparar con casillas y el chat de IA muestra tu cupo mensual.',
            en: 'On mobile, the action bar shows a label under each icon, and the price card has a button that matches the channel (Call, Write an email or Ask for price). VIP features are marked before you tap them, you can compare using checkboxes and the AI chat shows your monthly quota.',
            pt: 'No celular, a barra de ações mostra o nome sob cada ícone, e o cartão de preço tem um botão conforme o canal (Ligar, Escrever um e-mail ou Pedir preço). Os recursos VIP são marcados antes de você tocar neles, você pode comparar com caixas de seleção e o chat de IA mostra sua cota mensal.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4799
    {
        id: '2026-11-26-venue-experience-minimal-create-step',
        publishedAt: '2026-12-01T05:06:04Z',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Creá tu comercio o experiencia con solo cuatro datos',
            en: 'Create your venue or experience with just four details',
            pt: 'Crie seu comércio ou experiência com apenas quatro dados'
        },
        body: {
            es: 'El alta de un comercio o una experiencia ahora pide solo nombre, categoría, resumen y destino. Se crea un borrador y se abre el editor, que te avisa qué falta para publicar, por ejemplo la descripción.',
            en: 'Creating a venue or an experience now asks only for a name, category, summary and destination. A draft is created and the editor opens, telling you what is still missing to publish, such as the description.',
            pt: 'O cadastro de um comércio ou de uma experiência agora pede apenas nome, categoria, resumo e destino. Um rascunho é criado e o editor abre, avisando o que falta para publicar, como a descrição.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4714, #4715, #4718, #4720, #4735, #4737, #4739, #4747, #4754, #4755, #4758, #4759, #4766, #4781, #4784
    {
        id: '2026-11-23-listing-pages-easier-to-browse',
        publishedAt: '2026-12-01T04:06:04Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las fichas de alojamientos, experiencias y comer y salir son más fáciles de recorrer',
            en: 'Accommodation, experience and food and nightlife pages are easier to browse',
            pt: 'As páginas de hospedagens, experiências e gastronomia e saídas ficaram mais fáceis de explorar'
        },
        body: {
            es: 'Las pestañas de sección quedan fijas al bajar, las comodidades y la descripción larga se resumen con «Ver todas» y «Leer más», y cada alojamiento muestra a su anfitrión y sus reseñas destacadas. Las fotos se abren al instante en pantalla completa, sobre un fondo más oscuro. Además, las tres fichas siguen ahora el mismo orden y el mismo encabezado: el contacto aparece en un solo bloque con los logos de cada red, los locales muestran su mapa y su agenda junto a la carta en «Lo que ofrece», y las experiencias muestran el punto de encuentro en el mapa. En el celular, una barra fija abajo junta Consultar, WhatsApp, Llamar, Favorito, Compartir y Comparar.',
            en: 'Section tabs stay fixed as you scroll, amenities and long descriptions are summarized with «See all» and «Read more», and each accommodation shows its host and featured reviews. Photos open instantly in full screen, over a darker background. The three pages now also follow the same order and the same header: contact details sit in a single block with the logo of each network, venues show their map and their schedule next to the menu under «What they offer», and experiences show the meeting point on the map. On mobile, a bar fixed at the bottom gathers Ask, WhatsApp, Call, Favorite, Share and Compare.',
            pt: 'As abas de seção ficam fixas ao rolar, as comodidades e a descrição longa são resumidas com «Ver todas» e «Ler mais», e cada hospedagem mostra seu anfitrião e suas avaliações em destaque. As fotos abrem na hora em tela cheia, sobre um fundo mais escuro. Além disso, as três páginas agora seguem a mesma ordem e o mesmo cabeçalho: o contato fica em um único bloco com o logo de cada rede, os estabelecimentos mostram seu mapa e sua agenda junto ao cardápio em «O que oferece», e as experiências mostram o ponto de encontro no mapa. No celular, uma barra fixa embaixo reúne Consultar, WhatsApp, Ligar, Favorito, Compartilhar e Comparar.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4732
    {
        id: '2026-11-23-unpublish-without-plan',
        publishedAt: '2026-12-01T03:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Podés despublicar o pausar tu ficha aunque no tengas un plan activo',
            en: 'You can unpublish or pause your listing even without an active plan',
            pt: 'Você pode despublicar ou pausar seu anúncio mesmo sem um plano ativo'
        },
        body: {
            es: 'Si no tenés un plan activo, ahora podés despublicar o pausar una ficha. En alojamientos, desde «Más acciones → Despublicar»; en comercios y experiencias, a través del asistente de IA. Para volver a publicarla sigue haciendo falta un plan.',
            en: 'If you have no active plan, you can now unpublish or pause a listing. For accommodations, use "More actions → Unpublish"; for venues and experiences, use the AI assistant. Publishing it again still requires a plan.',
            pt: 'Se você não tem um plano ativo, agora pode despublicar ou pausar um anúncio. Em acomodações, use «Mais ações → Despublicar»; em estabelecimentos e experiências, use o assistente de IA. Para publicá-lo novamente ainda é necessário um plano.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4713
    {
        id: '2026-11-23-faster-mobile-home',
        publishedAt: '2026-12-01T02:06:04Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'La página de inicio carga más rápido en el celular',
            en: 'The home page loads faster on mobile',
            pt: 'A página inicial carrega mais rápido no celular'
        },
        body: {
            es: 'La portada muestra su contenido antes y la imagen principal aparece en menos de la mitad del tiempo. Además, mejoramos el contraste y las etiquetas de varios botones para que el sitio sea más fácil de usar con lectores de pantalla.',
            en: 'The home page shows its content sooner and the main image appears in less than half the time. We also improved the contrast and labels of several buttons so the site is easier to use with screen readers.',
            pt: 'A página inicial mostra seu conteúdo antes e a imagem principal aparece em menos da metade do tempo. Também melhoramos o contraste e os rótulos de vários botões para que o site seja mais fácil de usar com leitores de tela.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4414
    {
        id: '2026-11-16-owners-can-downgrade-their-plan',
        publishedAt: '2026-12-01T01:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Ya podés bajar de plan sin que te lo rechacen',
            en: 'You can now move to a lower plan without being turned down',
            pt: 'Agora você pode passar para um plano menor sem ser recusado'
        },
        body: {
            es: 'Si pagás con tarjeta, podés pedir un plan más chico desde Mi suscripción. El cambio queda programado para tu próxima fecha de cobro, el próximo cobro ya sale al precio nuevo y mientras tanto conservás todo lo de tu plan actual.',
            en: 'If you pay by card, you can ask for a smaller plan from My subscription. The change is scheduled for your next charge date, the next charge already comes at the new price, and until then you keep everything in your current plan.',
            pt: 'Se você paga com cartão, pode pedir um plano menor em Minha assinatura. A mudança fica programada para a sua próxima data de cobrança, a próxima cobrança já sai com o preço novo e, até lá, você mantém tudo o que o seu plano atual oferece.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4618, #4636
    {
        id: '2026-11-20-buy-one-time-highlights-in-store',
        publishedAt: '2026-12-01T00:06:04Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Ya podés comprar destaques de pago único en la tienda',
            en: 'You can now buy one-time highlights in the store',
            pt: 'Agora você pode comprar destaques de pagamento único na loja'
        },
        body: {
            es: 'En **Comprar complementos** elegís un impulso de visibilidad de 7 o 30 días y la ficha que querés destacar, y pagás una sola vez en Mercado Pago, sin cargar la tarjeta en Hospeda. Si la ficha no está publicada, te avisamos antes de pagar.',
            en: 'In **Buy add-ons** you pick a 7- or 30-day visibility boost and the listing you want to highlight, and pay once on Mercado Pago, without entering your card on Hospeda. If the listing is not published, we tell you before you pay.',
            pt: 'Em **Comprar complementos** você escolhe um impulso de visibilidade de 7 ou 30 dias e o anúncio que quer destacar, e paga uma só vez no Mercado Pago, sem informar o cartão no Hospeda. Se o anúncio não estiver publicado, avisamos antes de pagar.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4594, #4543, #4550, #4607, #4609
    {
        id: '2026-11-19-venue-pro-premium-promotions',
        publishedAt: '2026-11-30T23:06:04Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Con el plan Profesional o Premium ya podés cargar promociones',
            en: 'With the Professional or Premium plan you can now add promotions',
            pt: 'Com o plano Profissional ou Premium você já pode cadastrar promoções'
        },
        body: {
            es: 'En el editor de tu local, «Promociones» te deja crear, pausar y reactivar descuentos y ofertas: hasta 5 activas a la vez con Profesional, sin tope con Premium. Las pausadas no cuentan para el tope. Si tu plan no las incluye, la sección te dice desde qué plan están disponibles y te lleva a comparar planes.',
            en: 'In your venue editor, «Promotions» lets you create, pause and reactivate discounts and offers: up to 5 active at a time with Professional, no limit with Premium. Paused ones do not count toward the limit. If your plan does not include them, the section tells you which plan unlocks them and takes you to compare plans.',
            pt: 'No editor do seu local, «Promoções» permite criar, pausar e reativar descontos e ofertas: até 5 ativas ao mesmo tempo com Profissional, sem limite com Premium. As pausadas não contam para o limite. Se o seu plano não as inclui, a seção mostra a partir de qual plano estão disponíveis e leva você a comparar planos.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4541, #4608
    {
        id: '2026-11-19-venue-promotion-happy-hour',
        publishedAt: '2026-11-30T22:06:04Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Tus promos pueden valer solo en ciertos días y horas',
            en: 'Your promotions can run only on certain days and hours',
            pt: 'Suas promoções podem valer só em certos dias e horários'
        },
        body: {
            es: 'Al cargar una promoción podés activar una franja semanal, por ejemplo jueves de 22 a 01, aunque pase la medianoche. La ficha muestra el horario y, mientras la franja está vigente, tanto la ficha como la tarjeta de tu local en el listado dicen «Ahora».',
            en: 'When you add a promotion you can turn on a weekly window, for example Thursday from 22 to 01, even past midnight. Your page shows the schedule and, while the window is on, both your page and your venue card in the listing say "Now".',
            pt: 'Ao cadastrar uma promoção você pode ativar uma faixa semanal, por exemplo quinta das 22 à 01, mesmo depois da meia-noite. A página mostra o horário e, enquanto a faixa está vigente, tanto a página quanto o cartão do seu local na listagem dizem «Agora».'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4528
    {
        id: '2026-11-19-venue-event-ticket-link',
        publishedAt: '2026-11-30T21:06:04Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Tus eventos ya pueden tener un botón «Comprar entrada»',
            en: 'Your events can now have a «Buy tickets» button',
            pt: 'Seus eventos agora podem ter um botão «Comprar ingresso»'
        },
        body: {
            es: 'En **Mi comercio → Eventos** podés pegar el link de la ticketera donde ya vendés las entradas (Passline, Venti o tu web). En la ficha, ese evento muestra el botón «Comprar entrada», que abre la venta en una pestaña nueva.',
            en: 'In **My business → Events** you can paste the link to the ticketing site where you already sell tickets (Passline, Venti or your own website). On your listing, that event shows a «Buy tickets» button that opens the sale in a new tab.',
            pt: 'Em **Meu comércio → Eventos** você pode colar o link da plataforma onde já vende os ingressos (Passline, Venti ou seu site). Na ficha, esse evento mostra o botão «Comprar ingresso», que abre a venda em uma nova aba.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4457
    {
        id: '2026-11-17-ai-search-keeps-every-filter',
        publishedAt: '2026-11-30T20:06:04Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'La búsqueda con IA respeta todos los filtros que pedís',
            en: 'AI search keeps every filter you ask for',
            pt: 'A busca com IA respeita todos os filtros que você pede'
        },
        body: {
            es: 'Cuando le pedís a la búsqueda con IA algo como «cabaña para 4 con pileta en Colón», ahora aplica siempre el destino, el tipo, la cantidad de huéspedes y los servicios que nombraste. Antes, a veces se perdía alguno sin avisar.',
            en: 'When you ask AI search for something like "a cabin for 4 with a pool in Colón", it now always applies the destination, type, number of guests and amenities you named. Before, one of them could sometimes be dropped without notice.',
            pt: 'Quando você pede à busca com IA algo como «cabana para 4 com piscina em Colón», agora ela sempre aplica o destino, o tipo, a quantidade de hóspedes e os serviços que você mencionou. Antes, às vezes algum se perdia sem aviso.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4308, #4329
    {
        id: '2026-11-12-gallery-lightbox-captions',
        publishedAt: '2026-11-13T05:26:56Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las fotos de cada alojamiento muestran su epígrafe y su descripción',
            en: "Each stay's photos show their caption and description",
            pt: 'As fotos de cada hospedagem mostram sua legenda e sua descrição'
        },
        body: {
            es: 'Al abrir la galería de un alojamiento, debajo de cada foto ves el título, la descripción que escribió el anfitrión y, si corresponde, quién la sacó. En el celular, las descripciones largas se recortan con un «Ver más».',
            en: 'When you open a stay\'s gallery, under each photo you see its title, the description the host wrote and, where it applies, who took it. On your phone, long descriptions are trimmed with a "See more".',
            pt: 'Ao abrir a galeria de uma hospedagem, embaixo de cada foto você vê o título, a descrição que o anfitrião escreveu e, quando for o caso, quem a tirou. No celular, as descrições longas são cortadas com um «Ver mais».'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4306, #4327
    {
        id: '2026-11-12-ai-faq-draft',
        publishedAt: '2026-11-13T04:26:56Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'La IA te sugiere la respuesta de tus preguntas frecuentes',
            en: 'AI suggests answers for your FAQs',
            pt: 'A IA sugere a resposta das suas perguntas frequentes'
        },
        body: {
            es: 'Cuando pasás a pregunta frecuente algo que te preguntaron en **Preguntas a la IA**, el formulario tiene un botón nuevo: **Sugerir respuesta con IA**. Arma un borrador con los datos de tu ficha, en el idioma de la pregunta, para que lo revises y lo guardes vos. Si tu ficha todavía no tiene ese dato, te avisa en lugar de inventar: completalo y volvé a pedirlo. Está incluido en tu plan, con un tope mensual de sugerencias.',
            en: 'When you turn something visitors asked in **AI questions** into a FAQ, the form has a new button: **Suggest an answer with AI**. It drafts an answer from your listing details, in the language of the question, for you to review and save. If your listing does not have that information yet, it tells you instead of making it up: add it and ask again. It is included in your plan, with a monthly limit of suggestions.',
            pt: 'Quando você transforma em pergunta frequente algo que perguntaram em **Perguntas à IA**, o formulário tem um botão novo: **Sugerir resposta com IA**. Ele monta um rascunho com os dados da sua página, no idioma da pergunta, para você revisar e salvar. Se a sua página ainda não tem essa informação, ele avisa em vez de inventar: complete e peça de novo. Está incluído no seu plano, com um limite mensal de sugestões.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4321
    {
        id: '2026-11-12-listing-chat-knows-deposit-languages-events',
        publishedAt: '2026-11-13T03:26:56Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El chat de cada alojamiento sabe de seña, idiomas y eventos',
            en: "Each stay's chat knows about deposits, languages and events",
            pt: 'O chat de cada hospedagem sabe sobre sinal, idiomas e eventos'
        },
        body: {
            es: 'Si le preguntás al chat con IA de un alojamiento si piden seña, en qué idiomas te atienden o si podés hacer un cumpleaños, te responde con lo que cargó el anfitrión: el porcentaje de la seña, los idiomas y las condiciones del evento, notas incluidas.',
            en: "If you ask a stay's AI chat whether they take a deposit, which languages they speak or whether you can throw a birthday party, it answers with what the host filled in: the deposit percentage, the languages and the event conditions, notes included.",
            pt: 'Se você perguntar ao chat com IA de uma hospedagem se pedem sinal, em quais idiomas atendem ou se dá para fazer um aniversário, ele responde com o que o anfitrião preencheu: a porcentagem do sinal, os idiomas e as condições do evento, com as observações.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4322
    {
        id: '2026-11-12-amenities-editor-by-category',
        publishedAt: '2026-11-13T02:26:56Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Elegir servicios y comodidades ahora es más simple',
            en: 'Picking services and amenities is now simpler',
            pt: 'Escolher serviços e comodidades agora é mais simples'
        },
        body: {
            es: 'En **Servicios y comodidades** el catálogo se recorre por categorías, cada una con cuántas elegiste, y el buscador encuentra en todo el catálogo. Los detalles de cada ítem (privado o compartido, temporada, cargo extra) se editan en una ventana aparte, y las **Políticas** tienen ahora su propia página en el editor.',
            en: "In **Services and amenities** you browse the catalog by category, each showing how many you picked, and the search box looks through the whole catalog. Each item's details (private or shared, season, extra charge) are edited in a separate window, and **Policies** now have their own page in the editor.",
            pt: 'Em **Serviços e comodidades** o catálogo é percorrido por categorias, cada uma mostrando quantas você escolheu, e a busca procura no catálogo inteiro. Os detalhes de cada item (privado ou compartilhado, temporada, custo extra) são editados em uma janela à parte, e as **Políticas** agora têm sua própria página no editor.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4312
    {
        id: '2026-11-12-policies-deposit-languages-event-details',
        publishedAt: '2026-11-13T01:26:56Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Contá si pedís seña, en qué idiomas atendés y cómo son los eventos',
            en: 'Say whether you take a deposit, which languages you speak and how events work',
            pt: 'Informe se você pede sinal, em quais idiomas atende e como funcionam os eventos'
        },
        body: {
            es: 'En **Políticas** podés indicar si pedís seña para reservar, con su porcentaje y una nota, y los idiomas en que atendés. Si permitís eventos privados, sumá la cantidad máxima de invitados, el horario límite, si se puede poner música y si tiene costo extra. Todo aparece en las normas de tu ficha.',
            en: "Under **Policies** you can say whether you take a deposit to book, with its percentage and a note, and which languages you speak. If you allow private events, add the maximum number of guests, the end time, whether music is allowed and whether there is an extra charge. All of it shows in your listing's house rules.",
            pt: 'Em **Políticas** você pode indicar se pede sinal para reservar, com a porcentagem e uma observação, e os idiomas em que atende. Se você permite eventos privados, acrescente o número máximo de convidados, o horário limite, se pode ter música e se há custo extra. Tudo aparece nas regras da sua página.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4312
    {
        id: '2026-11-12-capacity-max-nights-and-clearable-fields',
        publishedAt: '2026-11-13T00:26:56Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Estadía mínima y máxima, una al lado de la otra',
            en: 'Minimum and maximum stay, side by side',
            pt: 'Estadia mínima e máxima, lado a lado'
        },
        body: {
            es: 'En **Capacidad y precio** la estadía máxima quedó junto a la mínima. Además, ahora podés vaciar la estadía mínima y partes de la dirección, como el piso, el departamento o el número, y el cambio se guarda.',
            en: 'In **Capacity and price** the maximum stay now sits next to the minimum. You can also clear the minimum stay and parts of the address, such as floor, apartment or number, and the change is saved.',
            pt: 'Em **Capacidade e preço** a estadia máxima ficou ao lado da mínima. Além disso, agora você pode apagar a estadia mínima e partes do endereço, como andar, apartamento ou número, e a mudança é salva.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4311
    {
        id: '2026-11-12-reorder-photos-by-dragging',
        publishedAt: '2026-11-12T23:26:56Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Ordená tus fotos arrastrándolas',
            en: 'Reorder your photos by dragging them',
            pt: 'Organize suas fotos arrastando-as'
        },
        body: {
            es: 'En **Fotos** podés agarrar una foto y soltarla donde quieras, y el orden se guarda solo. Los botones para subir y bajar siguen estando. Y cuando cambiás la portada, la galería muestra el mismo orden que queda guardado.',
            en: 'In **Photos** you can grab a photo and drop it wherever you want, and the order saves itself. The up and down buttons are still there. And when you change the cover, the gallery shows the same order that gets saved.',
            pt: 'Em **Fotos** você pode pegar uma foto e soltá-la onde quiser, e a ordem é salva sozinha. Os botões de subir e descer continuam lá. E quando você troca a capa, a galeria mostra a mesma ordem que fica salva.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4309
    {
        id: '2026-11-12-account-menu-collapsible-groups',
        publishedAt: '2026-11-12T22:26:56Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El menú de tu cuenta se pliega por secciones',
            en: 'Your account menu now collapses by section',
            pt: 'O menu da sua conta se recolhe por seções'
        },
        body: {
            es: 'En **Mi cuenta** cada grupo del menú se abre y se cierra, y la próxima vez lo encontrás como lo dejaste. El área de turista quedó al final y empieza cerrada, así tenés a mano lo que más usás.',
            en: 'In **My account** each menu group opens and closes, and next time you find it the way you left it. The traveller area moved to the bottom and starts closed, so what you use most stays at hand.',
            pt: 'Em **Minha conta** cada grupo do menu abre e fecha, e na próxima vez você o encontra como deixou. A área de turista ficou no final e começa fechada, para deixar à mão o que você mais usa.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4279, #4283
    {
        id: '2026-11-11-external-reputation-on-listings',
        publishedAt: '2026-11-12T03:47:08Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las fichas de alojamiento muestran sus reseñas de Google',
            en: 'Stay pages show their Google reviews',
            pt: 'As páginas de hospedagem mostram suas avaliações do Google'
        },
        body: {
            es: 'En la ficha de un alojamiento ves su calificación en Google y algunas reseñas tal como las escribieron los huéspedes, en su idioma original, con un link para leer todas. Si el alojamiento también está en otras plataformas, como Airbnb, aparece el acceso directo.',
            en: "On a stay's page you see its Google rating and a few reviews exactly as guests wrote them, in their original language, with a link to read them all. If the stay is also on other platforms, such as Airbnb, a direct link shows up too.",
            pt: 'Na página de uma hospedagem você vê a nota no Google e algumas avaliações exatamente como os hóspedes escreveram, no idioma original, com um link para ler todas. Se a hospedagem também estiver em outras plataformas, como o Airbnb, aparece o link direto.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4284
    {
        id: '2026-11-11-external-reputation-auto-enable',
        publishedAt: '2026-11-12T02:47:08Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Tus reseñas de Google se publican solas en cuanto cargan',
            en: 'Your Google reviews go live on their own as soon as they load',
            pt: 'Suas avaliações do Google são publicadas sozinhas assim que carregam'
        },
        body: {
            es: 'Cuando agregás tu ficha de Google en **Reputación externa** y trae calificación o reseñas, la sección se activa sola en tu página pública. Si la apagás o la prendés a mano, respetamos tu elección y no la volvemos a tocar.',
            en: 'When you add your Google listing under **External reputation** and it brings a rating or reviews, the section turns on by itself on your public page. If you switch it off or on yourself, we respect your choice and never touch it again.',
            pt: 'Quando você adiciona sua página do Google em **Reputação externa** e ela traz nota ou avaliações, a seção é ativada sozinha na sua página pública. Se você desligar ou ligar manualmente, respeitamos sua escolha e não mexemos mais.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4287
    {
        id: '2026-11-11-account-emails-plain-text',
        publishedAt: '2026-11-12T01:47:08Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los mails de tu cuenta llegan mejor a tu bandeja',
            en: 'Your account emails reach your inbox more reliably',
            pt: 'Os e-mails da sua conta chegam melhor à sua caixa de entrada'
        },
        body: {
            es: 'Los mails para restablecer la contraseña, verificar tu cuenta y avisarte de mensajes nuevos ahora incluyen también una versión en texto. Así es menos probable que terminen en spam, y se leen bien en cualquier programa de correo.',
            en: 'Emails to reset your password, verify your account and tell you about new messages now also include a plain-text version. That makes them less likely to land in spam, and they read well in any email app.',
            pt: 'Os e-mails para redefinir a senha, verificar sua conta e avisar sobre novas mensagens agora incluem também uma versão em texto. Assim é menos provável que caiam no spam, e eles ficam legíveis em qualquer programa de e-mail.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4288
    {
        id: '2026-11-11-listing-only-priced-filter',
        publishedAt: '2026-11-12T00:47:08Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El filtro de alojamientos con precio definido ya funciona',
            en: 'The filter for stays with a set price now works',
            pt: 'O filtro de hospedagens com preço definido agora funciona'
        },
        body: {
            es: 'Si destildás «Incluir sin precio» en el listado de alojamientos, ves solo los que tienen precio publicado, en lugar de una lista vacía. Lo mismo con «Incluir sin calificación».',
            en: 'Untick "Include without price" on the stays listing and you see only the ones with a published price, instead of an empty list. The same goes for "Include without rating".',
            pt: 'Se você desmarcar «Incluir sem preço» na lista de hospedagens, vê só as que têm preço publicado, em vez de uma lista vazia. O mesmo vale para «Incluir sem avaliação».'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4282
    {
        id: '2026-11-11-listing-chat-honest-answers',
        publishedAt: '2026-11-11T23:47:08Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El asistente de cada ficha responde en tu idioma y no inventa',
            en: 'Each listing assistant answers in your language and never makes things up',
            pt: 'O assistente de cada página responde no seu idioma e não inventa'
        },
        body: {
            es: 'Si preguntás en portugués o en inglés, la respuesta llega entera en ese idioma. Cuando la ficha no informa algo, como si se aceptan mascotas, el asistente te lo dice en lugar de suponerlo, y si tu grupo supera la capacidad te dice cuántos entran.',
            en: 'Ask in Portuguese or English and the whole answer comes back in that language. When the listing does not say something, such as whether pets are allowed, the assistant tells you so instead of guessing, and if your group is too big it tells you how many people fit.',
            pt: 'Se você perguntar em português ou em inglês, a resposta vem inteira nesse idioma. Quando a página não informa algo, como se aceitam animais de estimação, o assistente avisa em vez de supor, e se o seu grupo passar da capacidade ele diz quantas pessoas cabem.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4263, #4270, #4274
    {
        id: '2026-11-10-venue-min-age-scope',
        publishedAt: '2026-11-11T22:47:08Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Indicá desde cuándo rige la edad mínima de tu local',
            en: "Say when your venue's minimum age applies",
            pt: 'Informe quando vale a idade mínima do seu local'
        },
        body: {
            es: 'En **Info para salir** ahora elegís si la edad mínima rige **todo el día**, **desde una hora** (por ejemplo, desde la medianoche) o **solo en un sector o actividad**, como la pista o el show. Tu ficha lo muestra junto a la edad mínima y el aviso legal, para que las familias sepan cuándo pueden ir.',
            en: 'In **Night out info** you now choose whether the minimum age applies **all day**, **from a given time** (for example, from midnight) or **only in one area or activity**, such as the dance floor or the show. Your listing shows it next to the minimum age and the legal notice, so families know when they can come.',
            pt: 'Em **Info para sair** agora você escolhe se a idade mínima vale **o dia todo**, **a partir de um horário** (por exemplo, a partir da meia-noite) ou **só em um setor ou atividade**, como a pista ou o show. Sua página mostra isso junto da idade mínima e do aviso legal, para que as famílias saibam quando podem ir.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4266, #4269, #4294
    {
        id: '2026-11-10-ai-questions-tab',
        publishedAt: '2026-11-11T21:47:08Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Mirá qué le preguntan los turistas al asistente de tu ficha',
            en: 'See what travellers ask your listing assistant',
            pt: 'Veja o que os turistas perguntam ao assistente da sua página'
        },
        body: {
            es: 'En el editor de tu ficha hay una pestaña nueva, **Preguntas a la IA**, con lo que los visitantes le preguntaron al asistente, sin datos de quién preguntó. Arriba aparecen las que **quedaron sin responder** porque el dato no estaba en tu ficha, con un botón para **agregarlas como pregunta frecuente** en un clic. Además, si en la semana quedó alguna sin responder, te llega un **resumen por mail** (lo podés desactivar desde Preferencias). Las que ya viste las podés marcar con **Ya lo vi** para que no te tapen las nuevas (se pueden recuperar con **Deshacer**), con **Ver más** llegás a las más viejas, y si el asistente había respondido, la pregunta frecuente se abre **con su respuesta ya cargada** para que solo la revises.',
            en: "Your listing editor has a new **AI questions** tab with what visitors asked the assistant, without any data about who asked. At the top you see the ones that **went unanswered** because the information was not on your listing, with a button to **add them as a FAQ** in one click. And if any went unanswered during the week, you get an **email summary** (you can turn it off in Preferences). Mark the ones you have already seen with **I've seen this** so they do not bury the new ones (bring them back with **Undo**), use **View more** to reach older ones, and when the assistant had answered, the FAQ opens **with its answer already filled in** so you only need to review it.",
            pt: 'O editor da sua página tem uma nova aba, **Perguntas à IA**, com o que os visitantes perguntaram ao assistente, sem dados de quem perguntou. No topo aparecem as que **ficaram sem resposta** porque a informação não estava na sua página, com um botão para **adicioná-las como pergunta frequente** em um clique. E se alguma ficou sem resposta na semana, você recebe um **resumo por e-mail** (dá para desativar em Preferências). As que você já viu podem ser marcadas com **Já vi** para não esconderem as novas (dá para recuperá-las com **Desfazer**), com **Ver mais** você chega às mais antigas e, se o assistente tinha respondido, a pergunta frequente abre **com a resposta já preenchida** para você só revisar.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4221
    {
        id: '2026-11-08-venue-experience-services-editor',
        publishedAt: '2026-11-10T01:05:30Z',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Un editor de servicios más claro para tu local o experiencia',
            en: 'A clearer services editor for your venue or experience',
            pt: 'Um editor de serviços mais claro para seu local ou experiência'
        },
        body: {
            es: 'Los servicios destacados aparecen primero, hay un buscador y el resto se ordena por categorías. Además podés marcar cada servicio como **privado** o **compartido**, y como **todo el año** o **de temporada**, y se muestra en tu ficha pública. Sumamos nuevos servicios pensados para el Litoral y la cocina **Parrilla**.',
            en: 'Featured services show up first, there is a search box, and the rest is grouped by category. You can also mark each service as **private** or **shared**, and as **year-round** or **seasonal**, and it shows on your public listing. We added new services for the Litoral region and the **Parrilla** cuisine.',
            pt: 'Os serviços em destaque aparecem primeiro, há um buscador e o restante fica organizado por categorias. Você também pode marcar cada serviço como **privado** ou **compartilhado**, e como **o ano todo** ou **de temporada**, e isso aparece na sua página pública. Adicionamos novos serviços pensados para o Litoral e a culinária **Parrilla**.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4217, #4228
    {
        id: '2026-11-08-listing-policies',
        publishedAt: '2026-11-10T00:05:30Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Normas y políticas en tu ficha',
            en: 'House rules and policies on your listing',
            pt: 'Normas e políticas na sua página'
        },
        body: {
            es: 'Tu ficha ahora muestra un bloque de **Normas y políticas**: medios de pago, mascotas (sí, no o a consultar), fumar y eventos. En alojamientos suma check-in, check-out y cantidad de noches. Las editás desde el nuevo panel **Políticas** del editor, y el filtro de alojamientos que aceptan mascotas ahora usa esa información.',
            en: 'Your listing now shows a **House rules and policies** block: payment methods, pets (yes, no or on request), smoking and events. For stays it also includes check-in, check-out and number of nights. You edit them from the new **Policies** panel in the editor, and the pet-friendly filter now uses that information.',
            pt: 'Sua página agora mostra um bloco de **Normas e políticas**: formas de pagamento, animais de estimação (sim, não ou sob consulta), fumar e eventos. Nas hospedagens inclui também check-in, check-out e quantidade de noites. Você as edita no novo painel **Políticas** do editor, e o filtro de hospedagens que aceitam animais agora usa essa informação.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4200
    {
        id: '2026-11-07-publish-bars-and-boliches-in-comer-y-salir',
        publishedAt: '2026-11-09T23:05:30Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Publicá tu bar o tu boliche en Comer y salir',
            en: 'List your bar or nightclub in Comer y salir',
            pt: 'Publique seu bar ou sua balada no Comer y salir'
        },
        body: {
            es: 'Al cargar tu local elegís sus rubros, **Gastronomía** y **Noche**, y te preseleccionamos los que corresponden a su tipo. Los locales de noche suman la sección **Info para salir** (entrada, edad mínima y código de vestimenta) y aparecen en la nueva colección **Noche** de Comer y salir. Si sacás un rubro, te avisamos qué deja de verse, y tus datos quedan guardados por si lo volvés a agregar.',
            en: 'When you add your venue you choose its business lines, **Food** and **Nightlife**, and we preselect the ones that fit its type. Nightlife venues get the **Night out info** section (entry, minimum age and dress code) and appear in the new **Nightlife** collection in Comer y salir. If you remove a business line, we tell you what stops being shown, and your data stays saved in case you add it back.',
            pt: 'Ao cadastrar seu local, você escolhe os ramos, **Gastronomia** e **Noite**, e pré-selecionamos os que combinam com o tipo. Os locais noturnos ganham a seção **Info para sair** (entrada, idade mínima e traje) e aparecem na nova coleção **Noite** do Comer y salir. Se você tirar um ramo, avisamos o que deixa de aparecer, e seus dados ficam salvos caso você o adicione de novo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4161
    {
        id: '2026-11-06-amenity-details-and-feature-categories',
        publishedAt: '2026-11-06T22:01:16Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Contá si cada comodidad es privada o compartida, y si está todo el año',
            en: 'Say whether each amenity is private or shared, and whether it is available year-round',
            pt: 'Informe se cada comodidade é privativa ou compartilhada, e se está disponível o ano todo'
        },
        body: {
            es: 'En **Servicios y comodidades**, cada comodidad marcada tiene **Detalles**: podés indicar si es de uso privado o compartido y si está todo el año o es de temporada. Los huéspedes lo ven en la ficha. Además, las características ahora están ordenadas por categoría y hay grupos nuevos de comodidades, como Estacionamiento, Lavandería y Bienestar.',
            en: 'In **Services and amenities**, each checked amenity has **Details**: you can say whether it is private or shared, and whether it is available year-round or seasonal. Guests see it on your listing. Features are now grouped by category, and there are new amenity groups such as Parking, Laundry and Wellness.',
            pt: 'Em **Serviços e comodidades**, cada comodidade marcada tem **Detalhes**: você pode informar se é de uso privativo ou compartilhado e se está disponível o ano todo ou na temporada. Os hóspedes veem isso no anúncio. Além disso, as características agora estão organizadas por categoria e há novos grupos de comodidades, como Estacionamento, Lavanderia e Bem-estar.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4157
    {
        id: '2026-11-06-complete-amenity-filter-in-listings',
        publishedAt: '2026-11-06T21:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El filtro de comodidades de alojamientos ahora muestra todas',
            en: 'The accommodation amenity filter now lists them all',
            pt: 'O filtro de comodidades das hospedagens agora mostra todas'
        },
        body: {
            es: 'En el listado de alojamientos, el filtro de **Servicios** muestra todas las comodidades de alojamiento, y solo esas: ya no faltan opciones ni aparecen las de restaurantes o experiencias.',
            en: 'In the accommodation listing, the **Services** filter shows every accommodation amenity, and only those: no options are missing and restaurant or experience amenities no longer appear.',
            pt: 'Na listagem de hospedagens, o filtro de **Serviços** mostra todas as comodidades de hospedagem, e só elas: não faltam opções e as de restaurantes ou experiências não aparecem mais.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4143
    {
        id: '2026-11-05-choose-a-plan-from-your-trial',
        publishedAt: '2026-11-06T20:01:16Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Elegí tu plan desde tu prueba gratis',
            en: 'Choose your plan from your free trial',
            pt: 'Escolha seu plano a partir do seu teste grátis'
        },
        body: {
            es: 'En **Mi cuenta → Suscripción**, la tarjeta de tu prueba gratis ahora tiene el botón «Elegí tu plan», que te lleva directo a los planes de esa ficha, también cuando la prueba ya terminó.',
            en: 'In **My account → Subscription**, your free trial card now has a "Choose your plan" button that takes you straight to the plans for that listing, even after the trial has ended.',
            pt: 'Em **Minha conta → Assinatura**, o cartão do seu teste grátis agora tem o botão «Escolha seu plano», que leva direto aos planos desse anúncio, inclusive quando o teste já terminou.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4144
    {
        id: '2026-11-05-why-checkout-asks-for-your-email',
        publishedAt: '2026-11-06T19:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Ahora queda claro por qué el pago te pide el email de Mercado Pago',
            en: 'The checkout now explains why it asks for your Mercado Pago email',
            pt: 'O pagamento agora explica por que pede o email do Mercado Pago'
        },
        body: {
            es: 'Al suscribirte, el campo de email explica que Mercado Pago sólo acepta el pago desde la cuenta con ese email. Viene con el de tu cuenta de Hospeda: cambialo sólo si en Mercado Pago usás otro.',
            en: 'When you subscribe, the email field explains that Mercado Pago only accepts payment from the account with that email. It comes filled in with your Hospeda email: change it only if you use a different one in Mercado Pago.',
            pt: 'Ao assinar, o campo de email explica que o Mercado Pago só aceita o pagamento da conta com esse email. Ele já vem com o email da sua conta Hospeda: altere apenas se você usa outro no Mercado Pago.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4109
    {
        id: '2026-11-05-paying-keeps-your-published-listings',
        publishedAt: '2026-11-06T18:01:16Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Al pasar de la prueba gratis a un plan, tus fichas publicadas siguen igual',
            en: 'Moving from the free trial to a plan keeps your published listings as they are',
            pt: 'Ao passar do teste grátis para um plano, seus anúncios publicados continuam iguais'
        },
        body: {
            es: 'Si tu plan permite menos alojamientos de los que cargaste, al contratarlo quedan publicados los que publicaste más recientemente, los mismos que ya estaban en línea durante la prueba.',
            en: 'If your plan allows fewer properties than you have listed, the ones you published most recently stay published when you subscribe — the same ones that were live during your trial.',
            pt: 'Se o seu plano permite menos hospedagens do que você cadastrou, ao contratá-lo continuam publicadas as que você publicou mais recentemente, as mesmas que já estavam no ar durante o teste.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4111, #4132
    {
        id: '2026-11-05-price-on-request-cards',
        publishedAt: '2026-11-06T17:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los alojamientos sin precio ahora dicen «Precio a consultar»',
            en: 'Properties without a price now say “Price on request”',
            pt: 'Hospedagens sem preço agora dizem “Preço sob consulta”'
        },
        body: {
            es: 'En los listados, en la home y en el mapa, las tarjetas de alojamientos sin precio cargado muestran «Precio a consultar» y un botón **Consultar disponibilidad** que lleva a la ficha. Todas las tarjetas tienen el precio y el botón a la misma altura.',
            en: 'In listings, on the home page and on the map, cards for properties with no price show “Price on request” and a **Check availability** button that takes you to the listing. Every card shows the price and the button at the same height.',
            pt: 'Nas listagens, na página inicial e no mapa, os cartões de hospedagens sem preço mostram “Preço sob consulta” e um botão **Consultar disponibilidade** que leva ao anúncio. Todos os cartões mostram o preço e o botão na mesma altura.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4116
    {
        id: '2026-11-05-import-your-first-listing-without-a-plan',
        publishedAt: '2026-11-06T16:01:16Z',
        highlight: false,
        roles: ['USER', 'HOST'],
        section: 'accommodation',
        title: {
            es: 'Importá tu primer alojamiento desde un link, aunque todavía no tengas plan',
            en: 'Import your first property from a link, even before you have a plan',
            pt: 'Importe sua primeira hospedagem a partir de um link, mesmo sem ter um plano'
        },
        body: {
            es: 'Si estás por publicar tu primer alojamiento, en **Publicar** podés pegar el link de tu ficha en otro sitio y te armamos el alta con esos datos para que la revises. Ya no te pedimos un plan para eso.',
            en: 'If you are about to list your first property, in **Publish** you can paste the link to your listing on another site and we fill in the form with that information for you to review. You no longer need a plan for that.',
            pt: 'Se você está prestes a publicar sua primeira hospedagem, em **Publicar** você pode colar o link do seu anúncio em outro site e preenchemos o cadastro com esses dados para você revisar. Não pedimos mais um plano para isso.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4112
    {
        id: '2026-11-05-phone-numbers-as-you-write-them',
        publishedAt: '2026-11-06T15:01:16Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Escribí tu teléfono como siempre: nosotros lo ordenamos',
            en: 'Type your phone number however you like: we tidy it up',
            pt: 'Digite seu telefone como de costume: nós organizamos'
        },
        body: {
            es: 'En **Contacto y redes** podés cargar el teléfono y el WhatsApp con espacios, guiones, paréntesis, el 0 o el 15, por ejemplo `3442 45-2345` o `+54 9 3442 45-2345`. Lo guardamos en un único formato. Si el número no es válido, te decimos cómo escribirlo.',
            en: 'In **Contact and social**, you can enter your phone and WhatsApp with spaces, dashes, brackets, the leading 0 or the 15, for example `3442 45-2345` or `+54 9 3442 45-2345`. We save it in a single format. If the number is not valid, we tell you how to write it.',
            pt: 'Em **Contato e redes**, você pode informar o telefone e o WhatsApp com espaços, hífens, parênteses, o 0 ou o 15, por exemplo `3442 45-2345` ou `+54 9 3442 45-2345`. Guardamos tudo em um único formato. Se o número não for válido, dizemos como escrevê-lo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4110
    {
        id: '2026-11-05-cover-photo-outside-the-cap',
        publishedAt: '2026-11-06T14:01:16Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'La foto principal ya no ocupa un lugar de tu galería',
            en: 'Your main photo no longer takes a gallery slot',
            pt: 'A foto principal não ocupa mais um lugar da sua galeria'
        },
        body: {
            es: 'El tope de fotos de tu plan cuenta sólo la galería. Con un tope de 15, podés tener la foto principal y 15 fotos más, y el contador de **Fotos** muestra ese mismo número.',
            en: 'Your plan’s photo cap now counts the gallery only. With a cap of 15, you can have your main photo plus 15 more, and the **Photos** counter shows that same number.',
            pt: 'O limite de fotos do seu plano conta só a galeria. Com um limite de 15, você pode ter a foto principal e mais 15, e o contador de **Fotos** mostra esse mesmo número.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4113, #4133
    {
        id: '2026-11-05-photo-texts-panel-and-reminder',
        publishedAt: '2026-11-06T13:01:16Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Los textos de tus fotos ahora se guardan y se cierran solos',
            en: 'Your photo texts now save and close on their own',
            pt: 'Os textos das suas fotos agora são salvos e fecham sozinhos'
        },
        body: {
            es: 'En **Fotos**, al guardar los textos de una foto el panel se cierra solo, sin avisos en el medio, así podés completarlas una tras otra. Si salís de la sección con fotos sin descripción, te avisamos y podés completarlas en el momento o seguir igual.',
            en: 'In **Photos**, saving a photo’s texts now closes the panel on its own, with no prompts in between, so you can fill them in one after another. If you leave the section with photos that have no description, we let you know so you can fill them in right away or carry on.',
            pt: 'Em **Fotos**, ao salvar os textos de uma foto o painel fecha sozinho, sem avisos no meio, para você completá-las uma após a outra. Se você sair da seção com fotos sem descrição, avisamos para você completá-las na hora ou seguir assim mesmo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4114
    {
        id: '2026-11-05-video-link-in-every-plan',
        publishedAt: '2026-11-06T12:01:16Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Ahora podés sumar un video a tu alojamiento desde el plan Básico',
            en: 'You can now add a video to your listing from the Basic plan',
            pt: 'Agora você pode adicionar um vídeo à sua hospedagem a partir do plano Básico'
        },
        body: {
            es: 'En **Fotos**, la sección **Videos** acepta enlaces de YouTube, Vimeo o Dailymotion en todos los planes, incluida la prueba gratis. El video se ve en tu ficha pública.',
            en: 'In **Photos**, the **Videos** section takes YouTube, Vimeo or Dailymotion links on every plan, including the free trial. The video shows on your public listing.',
            pt: 'Em **Fotos**, a seção **Vídeos** aceita links do YouTube, Vimeo ou Dailymotion em todos os planos, incluído o teste grátis. O vídeo aparece no seu anúncio público.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4009, #4097
    {
        id: '2026-11-02-republish-billing-unpublished-venues-and-experiences',
        publishedAt: '2026-11-06T11:01:16Z',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Volvé a publicar las fichas que tu plan dejó sin publicar',
            en: 'Republish the listings your plan unpublished',
            pt: 'Publique de novo os anúncios que seu plano despublicou'
        },
        body: {
            es: 'En **Mi comercio**, las fichas de comer y salir y de experiencias que quedaron «Sin publicar por tu plan» ahora muestran el botón **Publicar de nuevo**.',
            en: 'In **My business**, food and experience listings marked "Unpublished by your plan" now show a **Publish again** button.',
            pt: 'Em **Meu negócio**, os anúncios de gastronomia e de experiências marcados como «Não publicado pelo seu plano» agora mostram o botão **Publicar de novo**.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4001, #4098
    {
        id: '2026-11-02-out-of-range-listing-pages-show-not-found',
        publishedAt: '2026-11-06T10:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las páginas de un listado que no existen ahora avisan que no hay nada',
            en: 'Listing pages that do not exist now say so',
            pt: 'Páginas de listagem que não existem agora avisam isso'
        },
        body: {
            es: 'Si entrás a una página de un listado que ya no existe, por ejemplo la 99 de alojamientos, ves la página de «Página no encontrada» en vez de un error o una lista vacía.',
            en: 'If you open a listing page that no longer exists, such as page 99 of stays, you now see the "Page not found" page instead of an error or an empty list.',
            pt: 'Se você abrir uma página de listagem que não existe mais, como a 99 de hospedagens, agora vê a página «Página não encontrada» em vez de um erro ou de uma lista vazia.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4020
    {
        id: '2026-11-02-lifting-a-moderation-keeps-published-listings',
        publishedAt: '2026-11-06T09:01:16Z',
        roles: ['HOST'],
        section: 'accommodation',
        highlight: false,
        title: {
            es: 'Al levantar una moderación no se baja ninguna ficha publicada',
            en: 'Lifting a moderation never takes down a published listing',
            pt: 'Ao levantar uma moderação nenhuma ficha publicada é despublicada'
        },
        body: {
            es: 'Si una ficha moderada se aprueba de nuevo y tu cupo está lleno, queda aprobada pero sin publicar, y tus fichas ya publicadas siguen visibles. Para publicarla, despublicá otra.',
            en: 'If a moderated listing is approved again and your quota is full, it stays approved but unpublished, and your already published listings stay visible. To publish it, unpublish another one.',
            pt: 'Se uma ficha moderada for aprovada de novo e sua cota estiver cheia, ela fica aprovada mas sem publicar, e suas fichas já publicadas continuam visíveis. Para publicá-la, despublique outra.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4006
    {
        id: '2026-11-02-admin-moderation-terms-list-loads',
        publishedAt: '2026-11-06T08:01:16Z',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        highlight: false,
        title: {
            es: 'La lista de términos de moderación vuelve a cargar',
            en: 'The moderation terms list loads again',
            pt: 'A lista de termos de moderação volta a carregar'
        },
        body: {
            es: 'En el panel de administración, el listado de términos de moderación vuelve a abrirse con su paginación, en lugar de mostrar un error.',
            en: 'In the admin panel, the moderation terms list opens again with its pagination, instead of showing an error.',
            pt: 'No painel de administração, a lista de termos de moderação volta a abrir com sua paginação, em vez de mostrar um erro.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4029
    {
        id: '2026-11-03-rich-text-editor-toolbar-dark-mode',
        publishedAt: '2026-11-06T07:01:16Z',
        roles: ['HOST', 'EDITOR'],
        section: 'accommodation',
        highlight: false,
        title: {
            es: 'El editor de texto se ve bien en modo oscuro',
            en: 'The text editor looks right in dark mode',
            pt: 'O editor de texto fica bom no modo escuro'
        },
        body: {
            es: 'La barra de herramientas y el área de escritura del editor de texto de fichas, notas y eventos ahora usan los colores del modo oscuro, sin el bloque blanco de antes.',
            en: 'The toolbar and writing area of the text editor for listings, posts and events now use dark mode colors, without the white block it had before.',
            pt: 'A barra de ferramentas e a área de escrita do editor de texto de fichas, notas e eventos agora usam as cores do modo escuro, sem o bloco branco de antes.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4000
    {
        id: '2026-11-02-accommodation-save-rejects-unknown-fields',
        publishedAt: '2026-11-06T06:01:16Z',
        roles: ['HOST'],
        section: 'accommodation',
        highlight: false,
        title: {
            es: 'Al guardar un alojamiento, los campos mal enviados ahora avisan',
            en: 'Saving an accommodation now warns about fields sent the wrong way',
            pt: 'Ao salvar uma acomodação, os campos enviados de forma errada agora avisam'
        },
        body: {
            es: 'Si al guardar tu alojamiento se manda un dato que no se puede guardar de esa forma, ahora recibís un error que nombra el campo, en lugar de ver "guardado" sin que se haya guardado nada. Los datos de capacidad, ubicación y precio se guardan como siempre.',
            en: 'If saving your accommodation sends a value that cannot be saved that way, you now get an error naming the field, instead of seeing "saved" when nothing was saved. Capacity, location and price data are saved as usual.',
            pt: 'Se ao salvar sua acomodação for enviado um dado que não pode ser salvo dessa forma, agora você recebe um erro que nomeia o campo, em vez de ver "salvo" sem que nada tenha sido salvo. Os dados de capacidade, localização e preço são salvos como sempre.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4031
    {
        id: '2026-11-03-accommodation-list-filter-by-currency-and-date',
        publishedAt: '2026-11-06T05:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los alojamientos se pueden filtrar por moneda y por fecha de alta',
            en: 'Accommodations can now be filtered by currency and listing date',
            pt: 'As acomodações agora podem ser filtradas por moeda e por data de cadastro'
        },
        body: {
            es: 'El listado público de alojamientos ahora respeta el filtro por **moneda** del precio y por **fecha de alta** (desde y hasta). Combinados con el tipo, devuelven solo los alojamientos que cumplen todo.',
            en: 'The public accommodation list now respects the filter by price **currency** and by **listing date** (from and to). Combined with the type, they return only the accommodations that match everything.',
            pt: 'A lista pública de acomodações agora respeita o filtro por **moeda** do preço e por **data de cadastro** (desde e até). Combinados com o tipo, devolvem apenas as acomodações que atendem a tudo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3898
    {
        id: '2026-10-29-restaurants-section-is-now-comer-y-salir',
        publishedAt: '2026-10-30T06:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Restaurantes y bares ahora están en Comer y salir',
            en: 'Restaurants and bars now live in Food & nightlife',
            pt: 'Restaurantes e bares agora estão em Comer e sair'
        },
        body: {
            es: 'La sección de restaurantes, bares y locales tiene nombre nuevo: **Comer y salir**. Los enlaces viejos y los QR impresos siguen funcionando: te llevan solos a la página nueva.',
            en: 'The section for restaurants, bars and venues has a new name: **Food & nightlife**. Old links and printed QR codes keep working: they take you to the new page on their own.',
            pt: 'A seção de restaurantes, bares e locais tem um nome novo: **Comer e sair**. Os links antigos e os QR impressos continuam funcionando: levam você sozinhos à página nova.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3824
    {
        id: '2026-10-26-admin-social-secrets-masked',
        publishedAt: '2026-10-30T05:31:48Z',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Los valores secretos de la configuración de redes ya no se muestran',
            en: 'Secret social settings values are no longer shown',
            pt: 'Os valores secretos das configurações de redes não aparecem mais'
        },
        body: {
            es: 'En el panel, la lista y la búsqueda de configuraciones de redes sociales muestran ahora los valores de tipo secreto como «***», igual que en el resto del panel, y nunca en claro.',
            en: 'In the panel, the social settings list and search now show secret-type values as "***", like the rest of the panel, never in plain text.',
            pt: 'No painel, a lista e a busca das configurações de redes sociais agora mostram os valores do tipo secreto como «***», como no resto do painel, e nunca em texto claro.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3811
    {
        id: '2026-10-25-listing-summary-in-portuguese',
        publishedAt: '2026-10-30T04:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los listados de Comer y salir y de experiencias se leen en portugués',
            en: 'Food & nightlife and experiences listings now read in Portuguese',
            pt: 'As listagens de Comer e sair e de experiências agora aparecem em português'
        },
        body: {
            es: 'En portugués, la línea que resume cuántos resultados hay y qué filtros aplicaste en Comer y salir y en experiencias ya no aparece en español.',
            en: 'In Portuguese, the line that sums up how many results there are and which filters you applied in Food & nightlife and experiences no longer appears in Spanish.',
            pt: 'Em português, a linha que resume quantos resultados há e quais filtros você aplicou em Comer e sair e em experiências não aparece mais em espanhol.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3833
    {
        id: '2026-10-26-checkout-straight-to-mercadopago',
        publishedAt: '2026-10-30T03:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Suscribirte ahora te lleva directo a Mercado Pago',
            en: 'Subscribing now takes you straight to Mercado Pago',
            pt: 'Assinar agora leva você direto ao Mercado Pago'
        },
        body: {
            es: 'Al confirmar tu suscripción, pasás directamente a pagar en Mercado Pago, sin una pantalla intermedia ni un segundo botón. Si dejaste el pago a medias, volver a elegir el mismo plan te lleva al mismo pago, sin crear otro.',
            en: 'When you confirm your subscription you go straight to pay on Mercado Pago, with no intermediate screen or second button. If you left the payment halfway, choosing the same plan again takes you back to that same payment instead of creating another one.',
            pt: 'Ao confirmar sua assinatura, você vai direto pagar no Mercado Pago, sem uma tela intermediária nem um segundo botão. Se deixou o pagamento pela metade, escolher o mesmo plano de novo leva você ao mesmo pagamento, sem criar outro.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3800
    {
        id: '2026-10-25-grace-period-reminders',
        publishedAt: '2026-10-30T02:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Te avisamos antes de que termine el plazo para regularizar tu pago',
            en: 'We remind you before the time to settle your payment runs out',
            pt: 'Avisamos você antes de acabar o prazo para regularizar seu pagamento'
        },
        body: {
            es: 'Si un cobro de tu suscripción no pasa y entrás en el período de gracia, ahora te mandamos un recordatorio por correo unos días antes de que venza y otro el día anterior, una sola vez cada uno.',
            en: 'If a charge on your subscription fails and you enter the grace period, we now email you a reminder a few days before it ends and another the day before, once each.',
            pt: 'Se uma cobrança da sua assinatura não passar e você entrar no período de carência, agora enviamos um lembrete por e-mail alguns dias antes do vencimento e outro no dia anterior, uma única vez cada.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3805
    {
        id: '2026-10-25-newsletter-subscribers-list-loads',
        publishedAt: '2026-10-30T01:31:48Z',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'El listado de suscriptores al newsletter vuelve a cargar',
            en: 'The newsletter subscribers list loads again',
            pt: 'A lista de assinantes da newsletter volta a carregar'
        },
        body: {
            es: 'En el panel, la lista de suscriptores al newsletter daba error y no mostraba nada. Ahora carga con sus filtros por estado, canal, idioma y búsqueda por email, e incluye a quienes se suscribieron sin tener cuenta.',
            en: 'In the panel, the newsletter subscribers list failed and showed nothing. It now loads with its filters by status, channel, language and email search, and includes people who subscribed without an account.',
            pt: 'No painel, a lista de assinantes da newsletter dava erro e não mostrava nada. Agora carrega com seus filtros por status, canal, idioma e busca por email, e inclui quem se inscreveu sem ter conta.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3726
    {
        id: '2026-10-20-plans-for-every-listing',
        publishedAt: '2026-10-30T00:31:48Z',
        highlight: false,
        section: 'all-owners',
        title: {
            es: 'Nuevos planes para publicar alojamientos, locales de Comer y salir y experiencias',
            en: 'New plans to list accommodations, Food & nightlife venues and experiences',
            pt: 'Novos planos para publicar hospedagens, locais de Comer e sair e experiências'
        },
        body: {
            es: 'Ahora podés publicar tu local gastronómico o tu experiencia, además de tu alojamiento, cada uno con sus propios planes. Empezás con 30 días de prueba gratis, sin cargar tarjeta, y recién después elegís si pagar. Todos los planes para publicar incluyen los beneficios de Turista VIP.',
            en: 'You can now list your food or nightlife venue or your experience, as well as your accommodation, each with its own plans. You start with a 30-day free trial, with no card required, and only then choose whether to pay. Every publishing plan includes the Tourist VIP benefits.',
            pt: 'Agora você pode publicar seu estabelecimento gastronômico ou sua experiência, além da sua hospedagem, cada um com seus próprios planos. Você começa com 30 dias de teste grátis, sem cadastrar cartão, e só depois escolhe se quer pagar. Todos os planos para publicar incluem os benefícios do Turista VIP.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3743
    {
        id: '2026-10-21-passwords-accept-any-symbol',
        publishedAt: '2026-10-29T23:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Tu contraseña puede llevar cualquier símbolo',
            en: 'Your password can include any symbol',
            pt: 'Sua senha pode ter qualquer símbolo'
        },
        body: {
            es: 'Antes, una contraseña con un guion u otro símbolo poco común podía mostrarse en verde y después ser rechazada. Ahora se acepta cualquier símbolo, y lo que ves al escribirla es exactamente lo que se valida al registrarte o al cambiarla.',
            en: 'Previously, a password with a hyphen or another uncommon symbol could show as valid and then be rejected. Now any symbol is accepted, and what you see while typing it is exactly what is checked when you sign up or change it.',
            pt: 'Antes, uma senha com hífen ou outro símbolo pouco comum podia aparecer como válida e depois ser rejeitada. Agora qualquer símbolo é aceito, e o que você vê ao digitá-la é exatamente o que é validado ao se cadastrar ou alterá-la.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3774
    {
        id: '2026-10-23-account-and-forms-polish',
        publishedAt: '2026-10-29T22:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Tu cuenta y los formularios, más prolijos',
            en: 'Your account and forms, tidier',
            pt: 'Sua conta e os formulários, mais caprichados'
        },
        body: {
            es: 'El mapa de la ubicación deja claro cuándo todavía no marcaste el lugar y que el pin se puede arrastrar. «Mis consultas» se lee bien en el celular, y si entrás a cargar eventos sin permiso te explicamos cómo sumarte como editor en lugar de mandarte a tu cuenta sin aviso.',
            en: 'The location map makes it clear when you have not placed the spot yet and that the pin can be dragged. «My enquiries» reads well on mobile, and if you open the event pages without access we explain how to become an editor instead of sending you back to your account without a word.',
            pt: 'O mapa da localização deixa claro quando você ainda não marcou o lugar e que o pino pode ser arrastado. «Minhas consultas» fica legível no celular, e se você abrir as páginas de eventos sem permissão explicamos como virar editor em vez de mandar você para a sua conta sem aviso.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3759
    {
        id: '2026-10-23-withdrawal-button-readable',
        publishedAt: '2026-10-29T21:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El botón de arrepentimiento se lee bien en tema claro y oscuro',
            en: 'The withdrawal button is readable in light and dark themes',
            pt: 'O botão de arrependimento fica legível nos temas claro e escuro'
        },
        body: {
            es: 'En la página del botón de arrepentimiento, «Pedir la revocación» ahora tiene buen contraste en los dos temas. Antes, en el tema oscuro, el texto del botón casi no se veía.',
            en: 'On the withdrawal page, «Request revocation» now has good contrast in both themes. Previously, in the dark theme, the button text was barely visible.',
            pt: 'Na página do botão de arrependimento, «Pedir a revogação» agora tem bom contraste nos dois temas. Antes, no tema escuro, o texto do botão quase não aparecia.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3801
    {
        id: '2026-10-25-safer-data-validation',
        publishedAt: '2026-10-29T20:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Actualizamos la validación de datos con un parche de seguridad',
            en: 'We updated data validation with a security patch',
            pt: 'Atualizamos a validação de dados com um patch de segurança'
        },
        body: {
            es: 'La plataforma ahora valida lo que se envía con una versión corregida que no se puede saturar con listas muy grandes. No cambia nada en cómo usás el sitio ni el panel.',
            en: 'The platform now validates what is submitted with a patched version that cannot be overwhelmed by very large lists. Nothing changes in how you use the site or the panel.',
            pt: 'A plataforma agora valida o que é enviado com uma versão corrigida que não pode ser sobrecarregada com listas muito grandes. Nada muda na forma como você usa o site ou o painel.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3775, #3783, #3785, #3792
    {
        id: '2026-10-24-mobile-floating-dock',
        publishedAt: '2026-10-29T19:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'En el celular, los botones flotantes ya no tapan las tarjetas',
            en: 'On mobile, floating buttons no longer cover the cards',
            pt: 'No celular, os botões flutuantes não cobrem mais os cartões'
        },
        body: {
            es: 'Filtros, Lista/Mapa, la búsqueda con IA y «Volver arriba» ahora están juntos en una barra al pie de la pantalla, que se oculta al bajar y vuelve al subir. Al final de cada listado queda espacio libre, así que ningún precio ni botón queda tapado. Hasta en los celulares más angostos la barra entra en una sola fila.',
            en: 'Filters, List/Map, AI search and "Back to top" now sit together in one bar at the bottom of the screen, which hides as you scroll down and returns as you scroll up. Space is left free at the end of every listing, so no price or button is covered. Even on the narrowest phones the bar fits on a single row.',
            pt: 'Filtros, Lista/Mapa, a busca com IA e «Voltar ao topo» agora ficam juntos em uma barra no rodapé da tela, que se esconde ao rolar para baixo e volta ao rolar para cima. Sobra espaço livre no final de cada listagem, então nenhum preço ou botão fica coberto. Mesmo nos celulares mais estreitos a barra cabe em uma só linha.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3373
    {
        id: '2026-09-22-pages-recover-after-an-outage',
        publishedAt: '2026-10-01T10:45:21Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Si una sección falla, se recupera apenas se arregla',
            en: 'When a section fails, it recovers as soon as it is fixed',
            pt: 'Se uma seção falha, ela se recupera assim que é corrigida'
        },
        body: {
            es: 'Antes, cuando un listado no cargaba, ese error podía quedar guardado hasta dos horas y lo seguías viendo aunque el problema ya estuviera resuelto. Ahora la página vuelve sola en cuanto se arregla.',
            en: 'Previously, when a listing failed to load, that error could stay cached for up to two hours and you kept seeing it even after the problem was fixed. Now the page comes back on its own as soon as it is resolved.',
            pt: 'Antes, quando uma listagem não carregava, esse erro podia ficar guardado por até duas horas e você continuava vendo-o mesmo depois de o problema ser resolvido. Agora a página volta sozinha assim que é corrigida.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #3379
    {
        id: '2026-09-22-rss-feeds-signal-outages',
        publishedAt: '2026-10-01T09:45:21Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los feeds RSS avisan cuando algo falla, en vez de aparecer vacíos',
            en: 'RSS feeds now signal an outage instead of looking empty',
            pt: 'Os feeds RSS avisam quando algo falha, em vez de aparecerem vazios'
        },
        body: {
            es: 'Si seguís las publicaciones o los eventos por RSS, un problema temporal ya no te llega como un feed sin novedades: tu lector entiende que hubo un error y vuelve a intentar.',
            en: 'If you follow posts or events via RSS, a temporary problem no longer reaches you as a feed with no news: your reader understands there was an error and tries again.',
            pt: 'Se você acompanha as publicações ou os eventos por RSS, um problema temporário não chega mais como um feed sem novidades: seu leitor entende que houve um erro e tenta de novo.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #3370
    {
        id: '2026-09-22-double-click-save-no-longer-errors',
        publishedAt: '2026-10-01T08:45:21Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER', 'EDITOR'],
        section: 'all-owners',
        title: {
            es: 'Guardar dos veces seguidas ya no te da un error',
            en: 'Saving twice in a row no longer gives you an error',
            pt: 'Salvar duas vezes seguidas não gera mais um erro'
        },
        body: {
            es: 'Si hacés doble clic o tenés dos pestañas abiertas editando lo mismo, el sistema reconoce que es la misma acción repetida en lugar de cortar con un error.',
            en: 'If you double-click or have two tabs open editing the same thing, the system recognises it as the same repeated action instead of failing with an error.',
            pt: 'Se você clicar duas vezes ou tiver duas abas abertas editando a mesma coisa, o sistema reconhece que é a mesma ação repetida em vez de falhar com um erro.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    {
        id: '2026-09-08-mobile-menu-single-controls',
        publishedAt: '2026-09-23T15:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El menú del celular ya no repite los mismos botones',
            en: 'The mobile menu no longer repeats the same buttons',
            pt: 'O menu do celular não repete mais os mesmos botões'
        },
        body: {
            es: 'Los controles de idioma y preferencias aparecían dos veces al abrir el menú en pantallas chicas. Ahora hay uno solo de cada uno.',
            en: 'The language and preference controls used to appear twice when opening the menu on small screens. Now there is only one of each.',
            pt: 'Os controles de idioma e preferências apareciam duas vezes ao abrir o menu em telas pequenas. Agora há apenas um de cada.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-dialog-back-button',
        publishedAt: '2026-09-23T14:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El botón «atrás» del celular cierra el diálogo, no la página',
            en: 'The phone back button closes the dialog, not the page',
            pt: 'O botão «voltar» do celular fecha o diálogo, não a página'
        },
        body: {
            es: 'Si tenés abierto un diálogo y apretás «atrás», ahora se cierra el diálogo y te quedás donde estabas, en vez de salir de la ficha entera.',
            en: 'If a dialog is open and you press “back”, the dialog now closes and you stay where you were, instead of leaving the whole listing.',
            pt: 'Se um diálogo está aberto e você aperta «voltar», agora o diálogo fecha e você permanece onde estava, em vez de sair da ficha inteira.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-public-user-listings-are-actor-blind',
        publishedAt: '2026-09-23T13:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Tus borradores no se ven desde tu perfil público',
            en: 'Your drafts don’t show on your public profile',
            pt: 'Seus rascunhos não aparecem no seu perfil público'
        },
        body: {
            es: 'La lista pública de alojamientos de un anfitrión muestra únicamente los publicados. Un alojamiento en borrador o privado ya no aparece ahí para nadie, ni siquiera para vos mismo estando conectado.',
            en: "A host's public list of accommodations shows only the published ones. A draft or private accommodation no longer appears there for anyone, not even for you while signed in.",
            pt: 'A lista pública de acomodações de um anfitrião mostra apenas as publicadas. Uma acomodação em rascunho ou privada não aparece mais ali para ninguém, nem mesmo para você quando está conectado.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-single-brand-phone-number',
        publishedAt: '2026-09-23T12:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Un solo teléfono de contacto en todo el sitio',
            en: 'A single contact phone number across the whole site',
            pt: 'Um único telefone de contato em todo o site'
        },
        body: {
            es: 'El teléfono de Hospeda aparecía con formatos distintos según la página. Ahora es el mismo número en todas: en el botón de WhatsApp, en el enlace para llamar y en el texto visible.',
            en: "Hospeda's phone number used to appear in different formats depending on the page. Now it is the same number everywhere: on the WhatsApp button, on the call link and in the visible text.",
            pt: 'O telefone da Hospeda aparecia em formatos diferentes conforme a página. Agora é o mesmo número em todas: no botão de WhatsApp, no link para ligar e no texto visível.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-host-trade-benefit-usage-and-reviews',
        publishedAt: '2026-09-23T11:25:19Z',
        highlight: true,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Registrá el uso del beneficio y valorá a los proveedores',
            en: 'Record benefit usage and rate providers',
            pt: 'Registre o uso do benefício e avalie os fornecedores'
        },
        body: {
            es: 'El proveedor registra que te atendió y a vos te llega un pedido de confirmación de un solo clic. Una vez confirmado, podés dejarle una valoración pública, y él puede responderte. Sólo cuentan los usos confirmados.',
            en: 'The provider records that they served you and you get a one-click confirmation request. Once confirmed, you can leave them a public review, and they can reply to you. Only confirmed uses count.',
            pt: 'O fornecedor registra que atendeu você, e você recebe um pedido de confirmação com um só clique. Depois de confirmado, você pode deixar uma avaliação pública para ele, e ele pode responder. Só contam os usos confirmados.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-uploaded-photos-optimised-cards',
        publishedAt: '2026-09-23T10:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Las fotos que subís se muestran optimizadas en las tarjetas',
            en: 'The photos you upload are shown optimized on cards',
            pt: 'As fotos que você envia aparecem otimizadas nos cartões'
        },
        body: {
            es: 'Al subir una foto a tu ficha, la miniatura del listado se sirve ya redimensionada, así que la página carga más liviana sin que la imagen se vea peor.',
            en: 'When you upload a photo to your listing, the thumbnail in the results list is served already resized, so the page loads lighter without the image looking worse.',
            pt: 'Ao enviar uma foto para sua ficha, a miniatura da lista já vem redimensionada, então a página carrega mais leve sem a imagem ficar pior.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-provider-signup-benefit-value',
        publishedAt: '2026-09-23T09:25:19Z',
        highlight: false,
        section: 'provider',
        title: {
            es: 'El alta de proveedor sólo pide el valor cuando hace falta',
            en: 'Provider signup only asks for the value when it is needed',
            pt: 'O cadastro de fornecedor só pede o valor quando é necessário'
        },
        body: {
            es: 'Si tu beneficio es un porcentaje o un monto fijo, el formulario te pide el valor. Si es un 2x1 o una condición especial, ese campo directamente no aparece.',
            en: 'If your benefit is a percentage or a fixed amount, the form asks for the value. If it is a two-for-one or a special condition, that field simply does not appear.',
            pt: 'Se o seu benefício é uma porcentagem ou um valor fixo, o formulário pede o valor. Se é um 2x1 ou uma condição especial, esse campo simplesmente não aparece.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-ai-chat-answers-from-listing-faqs',
        publishedAt: '2026-09-23T08:25:19Z',
        highlight: true,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'El asistente responde con los datos reales de la ficha',
            en: 'The assistant answers with the listing’s real data',
            pt: 'O assistente responde com os dados reais da ficha'
        },
        body: {
            es: 'Si preguntás por el horario de ingreso o si aceptan mascotas, la respuesta sale de las preguntas frecuentes que cargó el anfitrión, no de un texto genérico.',
            en: 'If you ask about check-in times or whether pets are allowed, the answer comes from the FAQs the host filled in, not from generic text.',
            pt: 'Se você pergunta sobre o horário de check-in ou se aceitam pets, a resposta vem das perguntas frequentes que o anfitrião cadastrou, não de um texto genérico.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-slug-stays-put-after-publishing',
        publishedAt: '2026-09-23T07:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'El enlace de tu ficha no cambia solo al renombrarla',
            en: 'Your listing’s link no longer changes on its own when renamed',
            pt: 'O link da sua ficha não muda sozinho ao renomeá-la'
        },
        body: {
            es: 'Mientras la ficha está en borrador, el enlace sigue al nombre. Una vez publicada, cambiar el nombre ya no cambia el enlace salvo que lo pidas: te avisamos que Google y lo que hayas compartido apuntan al anterior.',
            en: 'While the listing is a draft, the link follows the name. Once published, renaming no longer changes the link unless you ask for it: we warn you that Google and anything you shared point to the old one.',
            pt: 'Enquanto a ficha está em rascunho, o link acompanha o nome. Depois de publicada, renomear não muda mais o link a não ser que você peça: avisamos que o Google e o que você compartilhou apontam para o anterior.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-bulk-photo-upload',
        publishedAt: '2026-09-23T06:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Subí muchas fotos de una sola vez',
            en: 'Upload many photos at once',
            pt: 'Envie várias fotos de uma vez só'
        },
        body: {
            es: 'Podés cargar una tanda entera de fotos sin que el sistema te corte a mitad de camino. Y si alguna vez llegás al límite, el aviso te lo dice en tu idioma.',
            en: 'You can upload a whole batch of photos without the system cutting you off halfway. And if you ever hit the limit, the notice tells you in your own language.',
            pt: 'Você pode enviar um lote inteiro de fotos sem que o sistema interrompa no meio do caminho. E, se algum dia atingir o limite, o aviso aparece no seu idioma.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-listing-editor-form-polish',
        publishedAt: '2026-09-23T05:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'El editor de tu ficha quedó más prolijo',
            en: 'Your listing editor got tidier',
            pt: 'O editor da sua ficha ficou mais organizado'
        },
        body: {
            es: 'Ajustamos el formulario de videos y los botones del editor: las etiquetas ya no se pegan a los campos, los títulos entran en un solo renglón y los botones tienen el tamaño que corresponde.',
            en: 'We tuned the video form and the editor buttons: labels no longer stick to their fields, titles fit on one line and buttons are the right size.',
            pt: 'Ajustamos o formulário de vídeos e os botões do editor: os rótulos não colam mais nos campos, os títulos cabem em uma linha e os botões têm o tamanho certo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-import-listing-keeps-formatting',
        publishedAt: '2026-09-23T04:25:19Z',
        highlight: true,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Importá tu ficha desde otra plataforma sin perder el formato',
            en: 'Import your listing from another platform without losing formatting',
            pt: 'Importe sua ficha de outra plataforma sem perder a formatação'
        },
        body: {
            es: 'Al importar una ficha, la descripción llega completa y con sus párrafos y saltos de línea tal como estaban, en vez de quedar como un bloque de texto corrido.',
            en: 'When importing a listing, the description arrives complete, with its paragraphs and line breaks intact, instead of collapsing into one run-on block.',
            pt: 'Ao importar uma ficha, a descrição chega completa e com seus parágrafos e quebras de linha, em vez de virar um bloco de texto corrido.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-menu-as-photo-or-pdf',
        publishedAt: '2026-09-23T03:25:19Z',
        highlight: true,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Subí tu carta como foto o PDF, no sólo como enlace',
            en: 'Upload your menu as a photo or PDF, not just a link',
            pt: 'Envie seu cardápio como foto ou PDF, não só como link'
        },
        body: {
            es: 'Ahora tenés tres formas de mostrar la carta: un enlace externo, una foto, un PDF, o cargarla plato por plato. Y el botón de la ficha dice si lo que hay es una foto o un PDF.',
            en: 'You now have three ways to show your menu: an external link, a photo, a PDF, or entering it dish by dish. And the button on your page says whether what is there is a photo or a PDF.',
            pt: 'Agora você tem três formas de mostrar o cardápio: um link externo, uma foto, um PDF, ou cadastrá-lo prato por prato. E o botão da ficha diz se o que há é uma foto ou um PDF.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-no-native-browser-dialogs',
        publishedAt: '2026-09-23T02:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Se terminaron los avisos grises del navegador',
            en: 'No more gray browser pop-ups',
            pt: 'Acabaram os avisos cinza do navegador'
        },
        body: {
            es: 'Borrar una colección, cancelar el boletín o pegar un enlace ya no abren esos cuadros grises del navegador: ahora son diálogos propios, en tu idioma y con el estilo del sitio.',
            en: 'Deleting a collection, unsubscribing from the newsletter or pasting a link no longer open those gray browser boxes: they are now proper dialogs, in your language and in the site’s style.',
            pt: 'Excluir uma coleção, cancelar a inscrição na newsletter ou colar um link não abre mais aquelas caixas cinza do navegador: agora são diálogos próprios, no seu idioma e com o estilo do site.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-single-auth-screen-with-tabs',
        publishedAt: '2026-09-23T01:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Entrar y registrarse, en una sola pantalla',
            en: 'Sign in and sign up on a single screen',
            pt: 'Entrar e cadastrar-se em uma única tela'
        },
        body: {
            es: 'Ahora hay una sola pantalla con dos pestañas. Si cambiás de pestaña, no perdés el email que ya escribiste ni el lugar al que ibas, y podés ver la contraseña que tipeás.',
            en: 'There is now a single screen with two tabs. Switching tabs keeps the email you already typed and where you were heading, and you can reveal the password as you type it.',
            pt: 'Agora há uma única tela com duas abas. Ao trocar de aba você não perde o e-mail já digitado nem para onde ia, e pode ver a senha enquanto digita.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-similar-listings-real-photos',
        publishedAt: '2026-09-23T00:25:19Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: '«Alojamientos similares» muestra fotos de verdad',
            en: '“Similar accommodations” shows real photos',
            pt: '«Acomodações similares» mostra fotos de verdade'
        },
        body: {
            es: 'La sección de alojamientos similares al pie de cada ficha ya no muestra recuadros vacíos: cada sugerencia aparece con su propia foto.',
            en: 'The “Similar accommodations” section at the bottom of each listing no longer shows empty boxes: every suggestion comes with its own photo.',
            pt: 'A seção de acomodações similares no rodapé de cada ficha não mostra mais quadros vazios: cada sugestão vem com sua própria foto.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-search-ignores-accents',
        publishedAt: '2026-09-22T23:25:19Z',
        highlight: true,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Buscá sin tildes y encontrá igual',
            en: 'Search without accents and still find it',
            pt: 'Busque sem acentos e encontre do mesmo jeito'
        },
        body: {
            es: 'Escribir «Colon» encuentra Colón, «Gualeguaychu» encuentra Gualeguaychú y «cabana» encuentra Cabaña. Ya no hace falta acertarle a la tilde ni a la eñe.',
            en: 'Typing “Colon” finds Colón, “Gualeguaychu” finds Gualeguaychú and “cabana” finds Cabaña. You no longer have to get the accent or the ñ right.',
            pt: 'Digitar «Colon» encontra Colón, «Gualeguaychu» encontra Gualeguaychú e «cabana» encontra Cabaña. Não é mais preciso acertar o acento nem o ñ.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-collections-update-without-reload',
        publishedAt: '2026-09-22T22:25:19Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Crear una colección ya no recarga la página',
            en: 'Creating a collection no longer reloads the page',
            pt: 'Criar uma coleção não recarrega mais a página'
        },
        body: {
            es: 'Al crear una colección de favoritos aparece al instante en la lista, con su aviso de confirmación, sin que se recargue nada.',
            en: 'When you create a favorites collection it shows up in the list instantly, with its confirmation notice, and nothing reloads.',
            pt: 'Ao criar uma coleção de favoritos ela aparece na hora na lista, com o aviso de confirmação, sem recarregar nada.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-editor-back-button-consistency',
        publishedAt: '2026-09-22T21:25:19Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Todos los editores tienen el mismo «Volver»',
            en: 'Every editor has the same “Back”',
            pt: 'Todos os editores têm o mesmo «Voltar»'
        },
        body: {
            es: 'Las secciones del editor comparten un mismo botón «Volver» que te deja siempre en el índice de tu ficha, vengas de donde vengas.',
            en: 'Editor sections now share a single “Back” button that always lands you on your listing’s index, no matter where you came from.',
            pt: 'As seções do editor compartilham um mesmo botão «Voltar» que sempre leva ao índice da sua ficha, venha de onde vier.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-menu-headers-readable',
        publishedAt: '2026-09-22T20:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los títulos de los menús se distinguen de sus opciones',
            en: 'Menu headings now stand apart from their items',
            pt: 'Os títulos dos menus se distinguem das opções'
        },
        body: {
            es: 'En los menús desplegables, el título de cada grupo se ve claramente distinto de las opciones que agrupa, tanto en modo claro como oscuro.',
            en: 'In dropdown menus, each group heading now looks clearly different from the items it groups, in both light and dark mode.',
            pt: 'Nos menus suspensos, o título de cada grupo fica claramente diferente das opções que agrupa, tanto no modo claro quanto no escuro.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-alt-text-reminder-on-photos',
        publishedAt: '2026-09-22T19:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Te avisamos si tus fotos quedaron sin descripción',
            en: 'We let you know if your photos were left without a description',
            pt: 'Avisamos se suas fotos ficaram sem descrição'
        },
        body: {
            es: 'Al salir de la sección de fotos, si alguna quedó sin texto alternativo te lo recordamos y te explicamos para qué sirve: para los lectores de pantalla y para que Google entienda tu ficha.',
            en: 'When you leave the photos section, if any photo is missing alt text we remind you and explain what it is for: screen readers, and helping Google understand your listing.',
            pt: 'Ao sair da seção de fotos, se alguma ficou sem texto alternativo, nós lembramos você e explicamos para que serve: para os leitores de tela e para o Google entender sua ficha.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-photo-thumbnails-less-covered',
        publishedAt: '2026-09-22T18:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Los botones ya no tapan tus fotos',
            en: 'Buttons no longer cover your photos',
            pt: 'Os botões não cobrem mais suas fotos'
        },
        body: {
            es: 'En la grilla de fotos, los controles pasaron a ocupar menos de la décima parte de cada miniatura, quedan dentro del recuadro y son cómodos de tocar en el celular.',
            en: 'In the photo grid, controls now take up less than a tenth of each thumbnail, stay inside the frame and are comfortable to tap on a phone.',
            pt: 'Na grade de fotos, os controles passaram a ocupar menos de um décimo de cada miniatura, ficam dentro do quadro e são confortáveis de tocar no celular.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-photo-quota-warning-before-upload',
        publishedAt: '2026-09-22T17:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Te avisamos antes de subir más fotos de las que entran',
            en: 'We warn you before uploading more photos than fit',
            pt: 'Avisamos antes de enviar mais fotos do que cabem'
        },
        body: {
            es: 'Si elegís más fotos de las que te quedan libres, te lo decimos con el número exacto antes de subir nada, en vez de cortar a mitad de camino.',
            en: 'If you pick more photos than you have room for, we tell you the exact number before uploading anything, instead of cutting off halfway.',
            pt: 'Se você escolher mais fotos do que o espaço disponível, avisamos o número exato antes de enviar qualquer coisa, em vez de cortar no meio.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-shared-report-view-is-clean',
        publishedAt: '2026-09-22T16:25:19Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El informe que compartís se ve limpio',
            en: 'The report you share looks clean',
            pt: 'O relatório que você compartilha aparece limpo'
        },
        body: {
            es: 'La vista compartida de un informe ya no arrastra restos del sitio: quien la abre ve el informe y nada más.',
            en: 'The shared view of a report no longer drags in leftovers from the site: whoever opens it sees the report and nothing else.',
            pt: 'A visualização compartilhada de um relatório não traz mais restos do site: quem abre vê o relatório e nada mais.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-featured-addon-offer-on-editor',
        publishedAt: '2026-09-22T15:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'La oferta para destacar aparece donde editás tu ficha',
            en: 'The offer to feature your listing shows where you edit it',
            pt: 'A oferta para destacar aparece onde você edita sua ficha'
        },
        body: {
            es: 'Si tu alojamiento todavía no está destacado, en el índice del editor ves la sección «Destacá este alojamiento» con la opción disponible. Si ya lo está por tu plan, la oferta no te molesta.',
            en: 'If your listing is not featured yet, the editor index shows the “Feature this accommodation” section with the available option. If your plan already grants it, the offer stays out of your way.',
            pt: 'Se sua acomodação ainda não está em destaque, o índice do editor mostra a seção «Destaque esta hospedagem» com a opção disponível. Se o seu plano já garante isso, a oferta não incomoda.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-menu-in-three-languages',
        publishedAt: '2026-09-22T14:25:19Z',
        highlight: true,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Tu carta, en español, inglés y portugués',
            en: 'Your menu in Spanish, English and Portuguese',
            pt: 'Seu cardápio em espanhol, inglês e português'
        },
        body: {
            es: 'Podés cargar el nombre y la descripción de cada sección y cada plato en los tres idiomas. En tu página aparece un selector para que el visitante elija en cuál leerla.',
            en: 'You can enter the name and description of every section and dish in all three languages. Your page shows a picker so visitors choose which one to read it in.',
            pt: 'Você pode cadastrar o nome e a descrição de cada seção e cada prato nos três idiomas. Na sua página aparece um seletor para o visitante escolher em qual ler.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-photo-per-dish',
        publishedAt: '2026-09-22T13:25:19Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Una foto por plato en tu carta',
            en: 'A photo per dish on your menu',
            pt: 'Uma foto por prato no seu cardápio'
        },
        body: {
            es: 'Cada plato puede llevar su propia foto, cargada desde la misma fila donde editás el precio, y se muestra junto al plato en tu página.',
            en: 'Each dish can carry its own photo, uploaded from the same row where you edit the price, and it shows next to the dish on your page.',
            pt: 'Cada prato pode ter sua própria foto, enviada da mesma linha onde você edita o preço, e ela aparece ao lado do prato na sua página.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-dietary-options-filter',
        publishedAt: '2026-09-22T12:25:19Z',
        highlight: true,
        roles: ['USER', 'VENUE_OWNER'],
        section: 'traveler',
        title: {
            es: 'Filtrá restaurantes por opciones sin gluten, veganas o sin lactosa',
            en: 'Filter restaurants by gluten-free, vegan or lactose-free options',
            pt: 'Filtre restaurantes por opções sem glúten, veganas ou sem lactose'
        },
        body: {
            es: 'Los restaurantes pueden declarar si tienen opciones sin gluten, veganas o sin lactosa, y aparecen en la sección «Características» de su página. Vos podés filtrar el listado por eso.',
            en: 'Restaurants can declare whether they offer gluten-free, vegan or lactose-free options, shown in the “Features” section of their page. You can filter the list by them.',
            pt: 'Os restaurantes podem declarar se têm opções sem glúten, veganas ou sem lactose, mostradas na seção «Características» da página. Você pode filtrar a lista por isso.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-multi-vertical-subscription-card',
        publishedAt: '2026-09-22T11:25:19Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Si tenés varias suscripciones, las ves todas',
            en: 'If you have several subscriptions, you see them all',
            pt: 'Se você tem várias assinaturas, vê todas'
        },
        body: {
            es: 'Cuando tenés más de una suscripción activa, tu cuenta te lo dice y el panel se abre con una pestaña por rubro, en vez de mostrarte sólo una y esconder el resto.',
            en: 'When you hold more than one active subscription, your account says so and the panel opens with one tab per category, instead of showing only one and hiding the rest.',
            pt: 'Quando você tem mais de uma assinatura ativa, sua conta informa isso e o painel abre com uma aba por ramo, em vez de mostrar só uma e esconder o resto.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-features-on-listing-pages',
        publishedAt: '2026-09-22T10:25:19Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Las páginas de restaurantes y experiencias muestran sus características',
            en: 'Restaurant and experience pages now show their features',
            pt: 'As páginas de restaurantes e experiências mostram suas características'
        },
        body: {
            es: 'Lo que cargó el dueño — desde «actividad al aire libre» hasta «aire acondicionado» — ahora se ve en la página pública, agrupado en «Características» y «Comodidades».',
            en: 'What the owner filled in — from “outdoor activity” to “air conditioning” — now shows on the public page, grouped under “Features” and “Amenities”.',
            pt: 'O que o dono cadastrou — de «atividade ao ar livre» a «ar-condicionado» — agora aparece na página pública, agrupado em «Características» e «Comodidades».'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-cuisine-type-catalog',
        publishedAt: '2026-09-22T09:25:19Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'El tipo de local y el tipo de cocina son dos cosas distintas',
            en: 'Venue type and cuisine type are two different things',
            pt: 'O tipo de local e o tipo de cozinha são duas coisas distintas'
        },
        body: {
            es: 'Podés declarar a la vez qué clase de local tenés — cervecería, parrilla, rotisería — y qué cocinas ofrecés, eligiendo más de una de un catálogo.',
            en: 'You can now state both what kind of venue you run — brewpub, grill, deli — and which cuisines you serve, picking more than one from a catalog.',
            pt: 'Você pode declarar ao mesmo tempo que tipo de local tem — cervejaria, churrascaria, rotisseria — e quais cozinhas oferece, escolhendo mais de uma de um catálogo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-listing-editor-by-sections',
        publishedAt: '2026-09-22T08:25:19Z',
        highlight: true,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El editor de tu comercio ahora va por secciones',
            en: 'Your business editor now works section by section',
            pt: 'O editor do seu comércio agora vai por seções'
        },
        body: {
            es: 'En vez de un formulario único gigante, ahora editás tu ficha por partes — datos, fotos, horarios, carta — como ya se hacía con los alojamientos. Cada sección se guarda por su cuenta.',
            en: 'Instead of one giant form, you now edit your listing in parts — details, photos, hours, menu — just like accommodations already worked. Each section saves on its own.',
            pt: 'Em vez de um formulário único gigante, agora você edita sua ficha por partes — dados, fotos, horários, cardápio — como já funcionava nas acomodações. Cada seção salva por conta própria.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-addon-raises-listing-quota',
        publishedAt: '2026-09-22T07:25:19Z',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Comprar un complemento te sube el cupo al instante',
            en: 'Buying an add-on raises your quota instantly',
            pt: 'Comprar um complemento aumenta sua cota na hora'
        },
        body: {
            es: 'Si llegaste al tope de fichas de tu plan, podés comprar un lugar extra y el cupo sube en el momento, sin cambiar de plan ni esperar al próximo período.',
            en: 'If you hit your plan’s listing cap, you can buy an extra slot and the quota goes up right away, with no plan change and no waiting for the next period.',
            pt: 'Se você atingiu o limite de fichas do seu plano, pode comprar uma vaga extra e a cota sobe na hora, sem trocar de plano nem esperar o próximo período.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-favourites-return-to-the-listing',
        publishedAt: '2026-09-22T06:25:19Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Guardar un favorito te devuelve al listado con tu filtro',
            en: 'Saving a favorite returns you to the list with your filter',
            pt: 'Salvar um favorito devolve você à lista com seu filtro'
        },
        body: {
            es: 'Si tocás el corazón o el modo comparar desde un listado filtrado, al volver seguís en ese listado con el filtro puesto, y no en tu cuenta.',
            en: 'If you tap the heart or compare mode from a filtered list, you come back to that list with the filter still applied, not to your account page.',
            pt: 'Se você toca no coração ou no modo comparar em uma lista filtrada, ao voltar continua nessa lista com o filtro aplicado, e não na sua conta.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-ai-writing-helpers',
        publishedAt: '2026-09-22T05:25:19Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER', 'EDITOR'],
        section: 'all-owners',
        title: {
            es: 'Ayuda con IA para escribir y traducir tus textos',
            en: 'AI help to write and translate your copy',
            pt: 'Ajuda com IA para escrever e traduzir seus textos'
        },
        body: {
            es: 'Desde el editor podés pedirle a la IA que mejore un texto o lo traduzca, además del chat de consultas.',
            en: 'From the editor you can ask the AI to improve a text or translate it, alongside the question chat.',
            pt: 'No editor você pode pedir à IA que melhore um texto ou o traduza, além do chat de dúvidas.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-whats-new-has-content',
        publishedAt: '2026-09-22T04:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Esta sección ahora te cuenta lo que cambió',
            en: 'This section now tells you what changed',
            pt: 'Esta seção agora conta o que mudou'
        },
        body: {
            es: '«Qué hay de nuevo» empezó a tener contenido de verdad, y cada novedad le llega sólo a quien le sirve: lo de anfitriones a los anfitriones, lo de restaurantes a los restaurantes.',
            en: '“What’s new” now has real content, and each item reaches only the people it is for: host news to hosts, restaurant news to restaurants.',
            pt: '«O que há de novo» passou a ter conteúdo de verdade, e cada novidade chega só a quem interessa: o de anfitriões aos anfitriões, o de restaurantes aos restaurantes.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-05-venue-experience-publish-free-trial',
        publishedAt: '2026-09-07T12:00:00Z',
        highlight: true,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Publicá tu comercio gratis con la prueba de 30 días',
            en: 'Publish your business for free with the 30-day trial',
            pt: 'Publique seu comércio de graça com o teste de 30 dias'
        },
        body: {
            es: 'El botón de publicar ahora te avisa cuando podés publicar gratis gracias a tu prueba de 30 días, sin pedirte ningún dato de pago.',
            en: 'The publish button now tells you when you can publish for free thanks to your 30-day trial, without asking for any payment details.',
            pt: 'O botão de publicar agora avisa quando você pode publicar de graça graças ao teste de 30 dias, sem pedir nenhum dado de pagamento.'
        }
    },
    {
        id: '2026-09-04-accommodation-videos',
        publishedAt: '2026-09-07T09:00:00Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Sumá un video a tu alojamiento',
            en: 'Add a video to your listing',
            pt: 'Adicione um vídeo à sua acomodação'
        },
        body: {
            es: 'Ya podés agregar un video a la ficha de tu alojamiento para mostrarlo en movimiento. Aparece en su propia sección, justo después de la descripción.',
            en: 'You can now add a video to your listing page to show it in motion. It appears in its own section, right after the description.',
            pt: 'Agora você pode adicionar um vídeo à ficha da sua acomodação para mostrá-la em movimento. Ele aparece em uma seção própria, logo após a descrição.'
        }
    },
    {
        id: '2026-09-03-ai-chat-venue-experience',
        publishedAt: '2026-09-07T06:00:00Z',
        highlight: true,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Chat con IA en restaurantes y experiencias',
            en: 'AI chat on restaurants and experiences',
            pt: 'Chat com IA em restaurantes e experiências'
        },
        body: {
            es: 'Ahora podés chatear con un asistente de IA directamente desde la página de un restaurante o una experiencia para resolver tus dudas al instante.',
            en: 'You can now chat with an AI assistant right from a restaurant or experience page to get your questions answered instantly.',
            pt: 'Agora você pode conversar com um assistente de IA diretamente na página de um restaurante ou experiência para tirar suas dúvidas na hora.'
        }
    },
    {
        id: '2026-09-03-venue-daily-menu',
        publishedAt: '2026-09-07T03:00:00Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Publicá el menú del día en tu página',
            en: "Publish today's specials on your page",
            pt: 'Publique o cardápio do dia na sua página'
        },
        body: {
            es: 'Ahora podés cargar el menú del día desde tu panel y se muestra automáticamente en tu página mientras esté vigente.',
            en: "You can now add today's specials from your dashboard, and they'll show automatically on your page while they're valid.",
            pt: 'Agora você pode cadastrar o cardápio do dia no seu painel, e ele aparece automaticamente na sua página enquanto estiver válido.'
        }
    }
] satisfies z.input<typeof WhatsNewCatalogSchema>);
