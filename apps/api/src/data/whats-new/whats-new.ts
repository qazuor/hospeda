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
    // origin: #4881, #4882, #4883
    {
        id: '2026-11-29-ai-monthly-quota-visible',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Ves cuántas consultas de IA te quedan este mes',
            en: 'See how many AI queries you have left this month',
            pt: 'Veja quantas consultas de IA ainda restam neste mês'
        },
        body: {
            es: 'En el chat con IA de cualquier alojamiento, local o experiencia, y en la búsqueda con IA, ahora ves cuántas consultas te quedan («Te quedan 9 de 10 consultas de IA este mes · Se renueva el 1 de diciembre») y un aviso claro cuando se agotan. El cupo es un único saldo mensual para todas las fichas y se renueva el día 1 de cada mes (hora de Argentina). Si publicás, en tu panel ves cuántas consultas de IA hicieron los viajeros sobre tus fichas este mes, y te avisamos por mail al llegar al 80% y al 100% del cupo de tu plan.',
            en: 'In the AI chat of any accommodation, venue or experience, and in AI search, you now see how many queries you have left ("You have 9 of 10 AI queries left this month · Renews on December 1") and a clear message when you run out. The quota is a single monthly balance shared across all listings and renews on the 1st of each month (Argentina time). If you host, your panel shows how many AI queries travellers made on your listings this month, and we email you when you reach 80% and 100% of your plan quota.',
            pt: 'No chat com IA de qualquer hospedagem, estabelecimento ou experiência, e na busca com IA, agora você vê quantas consultas ainda tem («Você tem 9 de 10 consultas de IA neste mês · Renova em 1 de dezembro») e um aviso claro quando elas acabam. A cota é um único saldo mensal para todos os anúncios e renova no dia 1 de cada mês (horário da Argentina). Se você anuncia, no seu painel vê quantas consultas de IA os viajantes fizeram nos seus anúncios neste mês, e avisamos por e-mail ao atingir 80% e 100% da cota do seu plano.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4360, #4431, #4797, #4800, #4802, #4809, #4816
    {
        id: '2026-11-14-connect-your-ai-assistant-to-hospeda',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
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
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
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
    // origin: #4869
    {
        id: '2026-11-29-admin-direct-emails',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Correos directos: mandá mails uno a uno con el diseño de Hospeda',
            en: 'Direct emails: send one-to-one emails with the Hospeda design',
            pt: 'E-mails diretos: envie e-mails individuais com o design da Hospeda'
        },
        body: {
            es: 'En Marketing → Correos directos escribís un correo para una o varias direcciones, por ejemplo una propuesta comercial. Cada destinatario recibe su propio mensaje con el diseño de Hospeda, y las respuestas te llegan a vos. Antes de mandar ves la vista previa y podés hacer un envío de prueba. El historial muestra a quién le llegó, y podés guardar plantillas para reusar. Si alguien pide la baja desde el link del correo, no se le puede volver a escribir.',
            en: 'In Marketing → Direct emails you write an email to one or more addresses, for example a business proposal. Each recipient gets their own message with the Hospeda design, and replies come to you. Before sending you see a preview and can send a test. The history shows who received it, and you can save templates to reuse. If someone opts out from the link in the email, they cannot be emailed again.',
            pt: 'Em Marketing → E-mails diretos você escreve um e-mail para um ou mais endereços, por exemplo uma proposta comercial. Cada destinatário recebe sua própria mensagem com o design da Hospeda, e as respostas chegam para você. Antes de enviar você vê a pré-visualização e pode fazer um envio de teste. O histórico mostra quem recebeu, e você pode salvar modelos para reutilizar. Se alguém pedir o descadastro pelo link do e-mail, não poderá receber novos e-mails.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4867
    {
        id: '2026-11-28-listing-qr-own-page-sticker',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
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
    // origin: #4840, #4862
    {
        id: '2026-11-27-newsletter-dynamic-accommodation-blocks',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Los newsletters pueden incluir alojamientos que se eligen solos al enviar',
            en: 'Newsletters can include accommodations picked automatically at send time',
            pt: 'Os newsletters podem incluir hospedagens escolhidas automaticamente no envio'
        },
        body: {
            es: 'En el editor de campañas podés insertar un bloque dinámico, por ejemplo "los 4 alojamientos más recientes". Se resuelve al enviar y llega como tarjetas compactas con foto, nombre, resumen y link. La vista previa y el envío de prueba ya muestran las tarjetas. Además, el interruptor "Ignorar límite de frecuencia" ahora sí incluye a quienes recibieron un mail hace poco.',
            en: 'In the campaign editor you can insert a dynamic block, for example "the 4 newest accommodations". It resolves at send time and arrives as compact cards with a photo, name, summary and link. The preview and the test send already show the cards. Also, the "Ignore frequency limit" switch now really includes people who got an email recently.',
            pt: 'No editor de campanhas você pode inserir um bloco dinâmico, por exemplo "as 4 hospedagens mais recentes". Ele é resolvido no envio e chega como cartões compactos com foto, nome, resumo e link. A pré-visualização e o envio de teste já mostram os cartões. Além disso, o interruptor "Ignorar limite de frequência" agora inclui de fato quem recebeu um e-mail recentemente.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4864
    {
        id: '2026-11-28-addon-checkout-return-actions',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Al volver de Mercado Pago, seguís la compra de tu complemento desde ahí',
            en: 'Back from Mercado Pago, you can continue your add-on purchase right there',
            pt: 'Ao voltar do Mercado Pago, você continua a compra do seu complemento ali mesmo'
        },
        body: {
            es: 'Si el pago de un complemento mensual quedó pendiente, la pantalla de vuelta te deja reintentar el pago o usar otro mail de Mercado Pago. Si la compra terminó sin activarse, podés empezar una compra nueva con un toque, sin volver a elegir el complemento.',
            en: 'If a monthly add-on payment is still pending, the return screen lets you retry the payment or use another Mercado Pago email. If the purchase ended without activating, you can start a new purchase in one tap, without choosing the add-on again.',
            pt: 'Se o pagamento de um complemento mensal ficou pendente, a tela de retorno permite tentar o pagamento de novo ou usar outro e-mail do Mercado Pago. Se a compra terminou sem ativar, você pode começar uma nova compra com um toque, sem escolher o complemento de novo.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4859, #4861
    {
        id: '2026-11-28-qr-codes-tags-utm-campaigns',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Los códigos QR se ordenan con etiquetas, filtros y campañas',
            en: 'QR codes now come with tags, filters and campaigns',
            pt: 'Os códigos QR agora têm etiquetas, filtros e campanhas'
        },
        body: {
            es: 'En **Códigos QR** ves el destino completo y lo copiás con un clic. En los códigos manuales editás los UTM desde la misma fila, sin tocar el resto del destino. Podés filtrar por origen, tipo de ficha, uso, estado, campaña y etiquetas, y crear tus propias etiquetas. El panel **Campañas** muestra cuántos códigos tiene cada campaña UTM y abre Umami ya filtrado por esa campaña.',
            en: 'In **QR codes** you see the full destination and copy it with one click. On manual codes you edit the UTM parameters right in the row, without touching the rest of the destination. You can filter by origin, listing type, use, status, campaign and tags, and create your own tags. The **Campaigns** panel shows how many codes each UTM campaign has and opens Umami already filtered by that campaign.',
            pt: 'Em **Códigos QR** você vê o destino completo e o copia com um clique. Nos códigos manuais você edita os UTM na própria linha, sem mexer no resto do destino. Dá para filtrar por origem, tipo de anúncio, uso, status, campanha e etiquetas, e criar suas próprias etiquetas. O painel **Campanhas** mostra quantos códigos cada campanha UTM tem e abre o Umami já filtrado por essa campanha.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4847
    {
        id: '2026-11-27-qr-real-hospeda-isotipo',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'El logo de Hospeda en el centro de los QR es el real',
            en: 'The Hospeda logo in the centre of QR codes is now the real one',
            pt: 'O logo da Hospeda no centro dos QR agora é o verdadeiro'
        },
        body: {
            es: 'Al elegir **Logo de Hospeda** como logo central, el código lleva el isotipo de la marca con sus colores, en SVG y en PNG, y sigue escaneando igual. Los QR ya impresos no cambian; una descarga nueva sale con el logo nuevo.',
            en: 'When you pick **Hospeda logo** as the centre logo, the code carries the brand isotype in its colours, in SVG and PNG, and still scans the same. Codes already printed do not change; a new download comes out with the new logo.',
            pt: 'Ao escolher **Logo da Hospeda** como logo central, o código leva o isotipo da marca com suas cores, em SVG e PNG, e continua escaneando igual. Os QR já impressos não mudam; um novo download sai com o logo novo.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4851
    {
        id: '2026-11-28-retry-recurring-addon-purchase',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Una compra de complemento sin terminar ya no te deja esperando',
            en: 'An unfinished add-on purchase no longer leaves you waiting',
            pt: 'Uma compra de complemento não concluída não deixa mais você esperando'
        },
        body: {
            es: 'Si dejaste el pago de un complemento mensual a medias, al volver a comprarlo retomás el mismo pago en Mercado Pago. Si cambiás el correo del pagador o Mercado Pago rechaza el primer cobro, podés empezar una compra nueva enseguida, sin esperar días.',
            en: 'If you left a monthly add-on payment halfway, buying it again resumes the same payment in Mercado Pago. If you change the payer email or Mercado Pago rejects the first charge, you can start a new purchase right away, without waiting days.',
            pt: 'Se você deixou o pagamento de um complemento mensal pela metade, ao comprá-lo de novo retoma o mesmo pagamento no Mercado Pago. Se mudar o e-mail do pagador ou o Mercado Pago recusar a primeira cobrança, você pode começar uma nova compra na hora, sem esperar dias.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4856
    {
        id: '2026-11-28-plain-description-no-italics',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Sin descripción con formato, tu texto se ve como lo escribiste',
            en: 'Without formatted descriptions, your text shows as you wrote it',
            pt: 'Sem descrição com formatação, seu texto aparece como você escreveu'
        },
        body: {
            es: 'Si tu plan no incluye la descripción con formato, la ficha pública muestra tu texto sin cursiva ni otros estilos. Los nombres con guion bajo, los emails y los enlaces se leen completos.',
            en: 'If your plan does not include formatted descriptions, the public listing shows your text without italics or other styling. Names with underscores, emails and links read in full.',
            pt: 'Se o seu plano não inclui a descrição com formatação, a página pública mostra seu texto sem itálico nem outros estilos. Nomes com sublinhado, e-mails e links aparecem completos.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4822
    {
        id: '2026-11-26-publish-limit-offers-addon',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Al llegar al tope de publicaciones te ofrecemos ampliarlo',
            en: 'When you reach your publishing limit we offer to extend it',
            pt: 'Ao atingir o limite de publicações oferecemos ampliá-lo'
        },
        body: {
            es: 'Cuando no podés publicar otra ficha porque llegaste al tope de tu plan, el aviso te ofrece subir de plan y, si hay un complemento a la venta, ampliar el tope con él. Si no hay ninguno, solo ves el cambio de plan.',
            en: 'When you cannot publish another listing because you hit your plan limit, the notice offers a plan upgrade and, if an add-on is on sale, extending the limit with it. If there is none, you only see the plan change.',
            pt: 'Quando você não pode publicar outra página porque atingiu o limite do plano, o aviso oferece mudar de plano e, se houver um complemento à venda, ampliar o limite com ele. Se não houver, você vê apenas a mudança de plano.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4854
    {
        id: '2026-11-28-limit-notice-offers-addon',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Al llegar a un límite te ofrecemos primero el complemento',
            en: 'When you hit a limit, we offer the add-on first',
            pt: 'Ao atingir um limite, oferecemos primeiro o complemento'
        },
        body: {
            es: 'Cuando llegás al tope de fotos de tu alojamiento y hay un pack a la venta, el aviso te ofrece ampliarlo primero y el cambio de plan después. Si no hay ningún complemento para ese límite, el aviso sigue ofreciendo solo cambiar de plan.',
            en: 'When you reach your listing photo limit and a pack is on sale, the notice offers you to extend it first and the plan change second. If there is no add-on for that limit, the notice still offers only a plan change.',
            pt: 'Quando você atinge o limite de fotos do seu alojamento e há um pacote à venda, o aviso oferece ampliá-lo primeiro e a mudança de plano depois. Se não houver complemento para esse limite, o aviso continua oferecendo apenas a mudança de plano.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4853
    {
        id: '2026-11-28-admin-moderate-owner-replies',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Ya podés moderar las respuestas de los dueños a las reseñas',
            en: "You can now moderate owners' replies to reviews",
            pt: 'Agora você pode moderar as respostas dos donos às avaliações'
        },
        body: {
            es: 'En la pestaña **Reseñas** de cada alojamiento del panel hay una sección **Respuestas del propietario**. Ves cada respuesta con su estado, filtrás las pendientes de moderación y las aprobás o rechazás con un motivo opcional. Se quitó la tarjeta «Responder», que ya no correspondía.',
            en: 'The **Reviews** tab of each accommodation in the panel now has an **Owner replies** section. You see each reply with its status, filter the ones pending moderation, and approve or reject them with an optional reason. The old «Reply» card was removed.',
            pt: 'Na aba **Avaliações** de cada alojamento do painel há uma seção **Respostas do proprietário**. Você vê cada resposta com seu estado, filtra as pendentes de moderação e as aprova ou rejeita com um motivo opcional. O cartão «Responder» antigo foi removido.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4817
    {
        id: '2026-11-26-reply-to-reviews',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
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
    // origin: #4813
    {
        id: '2026-11-26-rich-description-with-plan',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'La descripción con formato se publica tal cual si tu plan la incluye',
            en: 'Formatted descriptions are published as written if your plan includes them',
            pt: 'A descrição com formatação é publicada como você escreveu se o seu plano a inclui'
        },
        body: {
            es: 'Si tu plan incluye la descripción con formato, tu texto con negrita, cursiva y listas se muestra tal cual en la ficha pública de tu alojamiento.',
            en: "If your plan includes formatted descriptions, your text with bold, italics and lists is shown as written on your accommodation's public listing.",
            pt: 'Se o seu plano inclui a descrição com formatação, seu texto com negrito, itálico e listas aparece como você escreveu na página pública do seu alojamento.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4820
    {
        id: '2026-11-26-venue-experience-pro-premium-featured',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Tus planes Profesional y Premium destacan tu ficha',
            en: 'Your Professional and Premium plans feature your listing',
            pt: 'Seus planos Profissional e Premium destacam a sua página'
        },
        body: {
            es: 'Los planes Profesional y Premium de **Comer y salir** y de **Experiencias** ahora incluyen el destacado de la ficha, igual que en Alojamiento. No hace falta comprar un complemento para aparecer destacado.',
            en: 'The Professional and Premium plans of **Eat and drink** and **Experiences** now include listing highlighting, just like Accommodation. You no longer need to buy an add-on to be featured.',
            pt: 'Os planos Profissional e Premium de **Comer e sair** e de **Experiências** agora incluem o destaque da página, como em Hospedagem. Não é mais preciso comprar um complemento para aparecer em destaque.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4773
    {
        id: '2026-11-25-promotion-audience-all-or-vip',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Al crear una promoción ves qué público ve cada opción',
            en: 'When you create a promotion you see which audience each option reaches',
            pt: 'Ao criar uma promoção você vê qual público cada opção alcança'
        },
        body: {
            es: 'El selector **¿Quién ve esta promoción?** explica las dos opciones: **Para todos** llega a todos los turistas, y **Solo VIP** solo la ven los turistas con el plan Turista VIP, que además reciben un aviso por correo.',
            en: 'The **Who sees this promotion?** selector explains both options: **For everyone** reaches all tourists, and **VIP only** is seen only by tourists on the Tourist VIP plan, who also get an email notice.',
            pt: 'O seletor **Quem vê esta promoção?** explica as duas opções: **Para todos** alcança todos os turistas, e **Só VIP** só é vista pelos turistas com o plano Turista VIP, que também recebem um aviso por e-mail.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4681
    {
        id: '2026-11-22-host-dashboard-real-plan-status',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Tu panel muestra tu plan real, no «Sin suscripción activa»',
            en: 'Your dashboard shows your real plan, not «No active subscription»',
            pt: 'Seu painel mostra o seu plano real, e não «Sem assinatura ativa»'
        },
        body: {
            es: 'La tarjeta **Plan** del panel del anfitrión ahora muestra el plan que tenés, por ejemplo **Básico**, con cuándo es tu próximo cobro. Antes podía decir que no tenías suscripción activa teniéndola.',
            en: 'The **Plan** card on the host dashboard now shows the plan you have, for example **Basic**, with when your next charge is. Before, it could say you had no active subscription when you did.',
            pt: 'O cartão **Plano** do painel do anfitrião agora mostra o plano que você tem, por exemplo **Básico**, com a data da sua próxima cobrança. Antes podia dizer que você não tinha assinatura ativa tendo uma.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4845, #4843, #4837
    {
        id: '2026-11-27-price-alert-target-price',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['USER'],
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
    // origin: #4846
    {
        id: '2026-11-27-granted-plan-shown-as-current',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['USER'],
        title: {
            es: 'Si te cedieron un plan, lo ves como tu plan actual',
            en: 'If you were granted a plan, you see it as your current plan',
            pt: 'Se cederam um plano a você, ele aparece como seu plano atual'
        },
        body: {
            es: 'Si tenés Turista VIP cedido, el menú, las páginas de planes y el chat con IA lo muestran como tu plan actual, sin ofrecerte comprarlo de nuevo.',
            en: 'If you have a granted Tourist VIP, the menu, the plans pages and the AI chat show it as your current plan, without offering you to buy it again.',
            pt: 'Se você tem o Turista VIP cedido, o menu, as páginas de planos e o chat com IA o mostram como seu plano atual, sem oferecer a compra novamente.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4844
    {
        id: '2026-11-27-price-alert-hidden-without-price',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'La alerta de precio sólo aparece en fichas con precio',
            en: 'The price alert only appears on listings with a price',
            pt: 'O alerta de preço só aparece em fichas com preço'
        },
        body: {
            es: 'En las fichas con «Precio a consultar» ya no se ofrece la alerta de precio, que no podía funcionar sin un precio publicado.',
            en: 'Listings marked "Price on request" no longer offer the price alert, which could not work without a published price.',
            pt: 'Nas fichas com «Preço a consultar» o alerta de preço não é mais oferecido, pois não podia funcionar sem um preço publicado.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4841
    {
        id: '2026-11-27-listing-faqs-visible-again',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Las preguntas frecuentes de comercios y experiencias vuelven a verse',
            en: 'Business and experience FAQs show up again',
            pt: 'As perguntas frequentes de comércios e experiências voltam a aparecer'
        },
        body: {
            es: 'La ficha de un comercio o de una experiencia muestra otra vez sus preguntas frecuentes, en el orden que eligió su dueño. Las preguntas ocultas o borradas siguen sin mostrarse.',
            en: 'A business or experience page shows its FAQs again, in the order its owner chose. Hidden or deleted questions still stay out of sight.',
            pt: 'A página de um comércio ou de uma experiência volta a mostrar as perguntas frequentes, na ordem escolhida pelo dono. As perguntas ocultas ou excluídas continuam sem aparecer.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4839
    {
        id: '2026-11-27-public-web-visual-polish',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'La web se ve más prolija en preguntas frecuentes, tarjetas y páginas legales',
            en: 'The site looks tidier in FAQs, cards and legal pages',
            pt: 'O site está mais caprichado nas perguntas frequentes, nos cartões e nas páginas legais'
        },
        body: {
            es: 'Las preguntas frecuentes muestran un solo ícono por pregunta y el buscador te dice qué escribir. Los precios de las tarjetas entran en una línea, los índices de las páginas legales tienen formato propio y la alerta de precio activa aparece en su propia tarjeta.',
            en: 'FAQs show a single icon per question, and the search box tells you what to type. Card prices fit on one line, the legal pages have a proper table of contents, and an active price alert sits in its own card.',
            pt: 'As perguntas frequentes mostram um único ícone por pergunta, e a busca indica o que digitar. Os preços dos cartões cabem em uma linha, as páginas legais têm um índice com formato próprio e o alerta de preço ativo aparece em um cartão próprio.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4834
    {
        id: '2026-11-27-host-dashboard-plan-card',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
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
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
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
    // origin: #4821
    {
        id: '2026-11-26-listing-photos-one-editor',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Las fotos de tus fichas se manejan igual en todas las verticales',
            en: 'The photos of your listings work the same across all verticals',
            pt: 'As fotos das suas fichas funcionam da mesma forma em todas as verticais'
        },
        body: {
            es: 'Alojamientos, comercios y experiencias usan el mismo editor de fotos: podés subir, reordenar, elegir la portada y escribir el texto alternativo. El editor muestra cuántas fotos te permite tu plan y cuántas suman tus packs de fotos; si tenés más fotos que tu tope, te avisa cuáles no se muestran y podés reordenar para elegirlas.',
            en: 'Accommodations, venues and experiences use the same photo editor: you can upload, reorder, choose the cover photo and write the alt text. The editor shows how many photos your plan allows and how many your photo packs add; if you have more photos than your limit, it tells you which ones are not shown and you can reorder to choose them.',
            pt: 'Hospedagens, comércios e experiências usam o mesmo editor de fotos: você pode enviar, reordenar, escolher a capa e escrever o texto alternativo. O editor mostra quantas fotos o seu plano permite e quantas os seus pacotes de fotos somam; se você tiver mais fotos do que o seu limite, ele avisa quais não são exibidas e você pode reordenar para escolhê-las.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4810
    {
        id: '2026-11-26-destination-page-sticky-side-column',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'La página de destino es más cómoda de recorrer',
            en: 'The destination page is easier to browse',
            pt: 'A página do destino é mais confortável de percorrer'
        },
        body: {
            es: 'La columna lateral queda a la vista mientras bajás y la tarjeta del clima ya no se corta. El pie de página y el menú del celular quedan más limpios, con el menú de cuenta completo, y las migas de pan dicen «Departamentos».',
            en: 'The side column stays in view as you scroll and the weather card is no longer cut off. The footer and the mobile menu are cleaner, with the full account menu, and the breadcrumbs now say "Apartments".',
            pt: 'A coluna lateral fica à vista enquanto você rola e o cartão do clima não é mais cortado. O rodapé e o menu do celular ficam mais limpos, com o menu de conta completo, e as migalhas de pão dizem «Apartamentos».'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4818
    {
        id: '2026-11-26-listing-cards-unified-footer',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Las tarjetas de alojamientos, locales y experiencias se ven iguales y más limpias',
            en: 'Accommodation, venue and experience cards look the same and cleaner',
            pt: 'Os cartões de hospedagens, locais e experiências têm a mesma aparência e são mais limpos'
        },
        body: {
            es: 'Todas comparten un mismo pie con un solo botón y el precio o «Consultar precio», con el rango de precios como $/$$/$$$. Hay como máximo una insignia sobre la foto, y las tarjetas de eventos quedan más prolijas.',
            en: 'They all share one footer with a single button and the price or "Ask for price", with the price range shown as $/$$/$$$. There is at most one badge over the photo, and event cards are tidier.',
            pt: 'Todos compartilham o mesmo rodapé com um único botão e o preço ou «Consultar preço», com a faixa de preço como $/$$/$$$. Há no máximo um selo sobre a foto, e os cartões de eventos ficam mais organizados.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4823
    {
        id: '2026-11-26-listings-sort-filters-empty-states',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Los listados se ordenan y se filtran con más claridad',
            en: 'Listings are clearer to sort and filter',
            pt: 'As listagens são mais claras para ordenar e filtrar'
        },
        body: {
            es: '«Ordenar por» aparece arriba de los resultados, la frase del resultado es más corta y el panel de filtros se entiende mejor. Cuando no hay resultados, ves caminos reales para seguir, y las tarjetas de destino ya no dicen «0 alojamientos».',
            en: '"Sort by" appears above the results, the result phrase is shorter and the filter panel is easier to understand. When there are no results you see real ways forward, and destination cards no longer say "0 accommodations".',
            pt: '«Ordenar por» aparece acima dos resultados, a frase do resultado é mais curta e o painel de filtros é mais fácil de entender. Quando não há resultados, você vê caminhos reais para seguir, e os cartões de destino não dizem mais «0 hospedagens».'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4826
    {
        id: '2026-11-26-listing-detail-actions-and-compare',
        publishedAt: 'on-promotion',
        highlight: false,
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
    // origin: #4829
    {
        id: '2026-11-26-listing-detail-sections-gallery-reviews',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'La ficha ordena mejor su contenido y simplifica las opiniones',
            en: 'Listings organise their content better and simplify reviews',
            pt: 'A ficha organiza melhor o conteúdo e simplifica as avaliações'
        },
        body: {
            es: 'La descripción va primero, la galería y el visor de fotos mejoraron y las opiniones están en un solo bloque, «Tu opinión». Las promociones bloqueadas tienen una invitación clara a desbloquearlas y «Ver carta» de los locales aparece en un único lugar.',
            en: 'The description comes first, the gallery and photo viewer are better and reviews live in a single "Your opinion" block. Locked promotions have a clear call to action to unlock them and a venue\'s "View menu" appears in a single place.',
            pt: 'A descrição vem primeiro, a galeria e o visualizador de fotos melhoraram e as avaliações ficam em um único bloco, «Sua opinião». As promoções bloqueadas têm um convite claro para desbloqueá-las e o «Ver cardápio» dos locais aparece em um único lugar.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4825
    {
        id: '2026-11-26-home-and-pricing-clarity',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'La portada y los planes son más claros',
            en: 'The home page and plans are clearer',
            pt: 'A página inicial e os planos são mais claros'
        },
        body: {
            es: 'Las categorías se ordenan en una grilla pareja, el hero muestra la prueba social con «reseñas» y las flechas del carrusel de destinos son más grandes. Las tablas de planes se leen mejor y «Alertas y ofertas» figura como disponible.',
            en: 'Categories sit in an even grid, the hero shows social proof as "reviews" and the destination carousel arrows are bigger. Pricing tables are easier to read and "Alerts and deals" is marked as available.',
            pt: 'As categorias ficam em uma grade uniforme, o hero mostra a prova social como «avaliações» e as setas do carrossel de destinos são maiores. As tabelas de planos são mais fáceis de ler e «Alertas e ofertas» aparece como disponível.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4814
    {
        id: '2026-11-26-faq-legal-pages-and-maps',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Las preguntas frecuentes, las páginas legales y los mapas se usan mejor',
            en: 'FAQ, legal pages and maps are easier to use',
            pt: 'As perguntas frequentes, as páginas legais e os mapas são mais fáceis de usar'
        },
        body: {
            es: 'Las preguntas frecuentes tienen buscador y acordeones prolijos, y las páginas legales usan una sola numeración con un índice plegable en el celular. Los mapas encuadran todos los pines y, al tocar uno, aparece una tarjeta.',
            en: 'The FAQ has a search box and tidy accordions, and legal pages use a single numbering with a collapsible index on mobile. Maps frame all the pins and tapping one shows a card.',
            pt: 'As perguntas frequentes têm busca e acordeões organizados, e as páginas legais usam uma única numeração com um índice recolhível no celular. Os mapas enquadram todos os pinos e, ao tocar em um, aparece um cartão.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4783
    {
        id: '2026-11-25-account-form-controls-kit',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Los formularios de tu cuenta se ven y se usan igual en todas partes',
            en: 'Your account forms look and work the same everywhere',
            pt: 'Os formulários da sua conta têm a mesma aparência e funcionam igual em todo lugar'
        },
        body: {
            es: 'Las opciones, las horas, los precios y los selectores de Mi cuenta tienen ahora el mismo estilo, con el foco bien visible al navegar con teclado. La barra de guardado aparece solo cuando hay cambios y, al guardar, vuelve «Todo guardado».',
            en: 'Options, times, prices and selectors in My account now share the same style, with a clearly visible focus when navigating by keyboard. The save bar appears only when there are changes and, once saved, goes back to "All saved".',
            pt: 'As opções, os horários, os preços e os seletores de Minha conta agora têm o mesmo estilo, com o foco bem visível ao navegar pelo teclado. A barra de salvamento aparece só quando há alterações e, ao salvar, volta para «Tudo salvo».'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4788
    {
        id: '2026-11-25-account-menu-by-permissions',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'El menú de tu cuenta muestra solo lo que podés hacer',
            en: 'Your account menu shows only what you can do',
            pt: 'O menu da sua conta mostra apenas o que você pode fazer'
        },
        body: {
            es: 'El menú del avatar ahora lista únicamente las secciones de administración a las que tu cuenta tiene acceso, y las pantallas de negocio te llevan de vuelta a Mi cuenta si no corresponden. En el celular, la ficha muestra las estrellas y la cantidad de reseñas en una sola línea.',
            en: 'The avatar menu now lists only the management sections your account can access, and business screens send you back to My account if they do not apply. On mobile, a listing shows its stars and review count on a single line.',
            pt: 'O menu do avatar agora lista apenas as seções de administração às quais sua conta tem acesso, e as telas de negócio levam você de volta a Minha conta se não se aplicarem. No celular, a ficha mostra as estrelas e a quantidade de avaliações em uma única linha.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4785
    {
        id: '2026-11-25-listing-editor-shared-sections',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER'],
        title: {
            es: 'Los editores de tu ficha comparten las mismas secciones y son más claros',
            en: 'Your listing editors share the same sections and are clearer',
            pt: 'Os editores da sua ficha compartilham as mesmas seções e são mais claros'
        },
        body: {
            es: 'Preguntas frecuentes, fotos y traducciones se editan igual en tu alojamiento y en tu comercio. El resumen te dice qué falta y qué es solo recomendado, y los horarios del comercio se guardan y quedan después de recargar.',
            en: 'Frequently asked questions, photos and translations are edited the same way in your accommodation and your venue. The summary tells you what is missing and what is only recommended, and venue opening hours are saved and remain after reloading.',
            pt: 'Perguntas frequentes, fotos e traduções são editadas da mesma forma na sua hospedagem e no seu comércio. O resumo diz o que falta e o que é apenas recomendado, e os horários do comércio são salvos e permanecem após recarregar.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4786
    {
        id: '2026-11-25-listings-grouped-by-state',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Tus fichas aparecen ordenadas por estado',
            en: 'Your listings appear grouped by state',
            pt: 'Suas fichas aparecem organizadas por estado'
        },
        body: {
            es: 'En Mis alojamientos, Mis locales y Mis experiencias ves tus fichas en secciones con contador: publicadas, borradores, archivadas y borradas. Archivadas y borradas llegan plegadas, y una ficha moderada muestra el motivo. Además, en tus consultas las no leídas se destacan con una marca naranja.',
            en: 'In My accommodations, My venues and My experiences you see your listings in sections with a counter: published, drafts, archived and deleted. Archived and deleted ones come collapsed, and a moderated listing shows the reason. In your inquiries, unread ones are highlighted with an orange mark.',
            pt: 'Em Minhas hospedagens, Meus comércios e Minhas experiências você vê suas fichas em seções com contador: publicadas, rascunhos, arquivadas e excluídas. As arquivadas e excluídas chegam recolhidas, e uma ficha moderada mostra o motivo. Além disso, nas suas consultas as não lidas são destacadas com uma marca laranja.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4787
    {
        id: '2026-11-25-addons-page-and-plan-badge',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Tus complementos activos, en una página propia y más fáciles de elegir',
            en: 'Your active add-ons, on their own page and easier to choose',
            pt: 'Seus complementos ativos, em uma página própria e mais fáceis de escolher'
        },
        body: {
            es: 'En Suscripción ves solo los complementos que sirven para tu alojamiento, con su categoría y filtros. La página Complementos muestra únicamente los que tenés activos, y en los planes para anfitriones tu plan actual aparece marcado.',
            en: 'In Subscription you see only the add-ons that work for your accommodation, with their category and filters. The Add-ons page shows only the ones you have active, and on the host plans your current plan is marked.',
            pt: 'Em Assinatura você vê apenas os complementos que servem para a sua hospedagem, com categoria e filtros. A página Complementos mostra somente os que você tem ativos, e nos planos para anfitriões o seu plano atual aparece marcado.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4799
    {
        id: '2026-11-26-venue-experience-minimal-create-step',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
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
    // origin: #4789
    {
        id: '2026-11-25-breadcrumb-navigation',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Ahora ves en qué parte del sitio estás, con un camino para volver',
            en: 'You now see where you are on the site, with a path back',
            pt: 'Agora você vê em que parte do site está, com um caminho para voltar'
        },
        body: {
            es: 'Las fichas, los destinos, Mi cuenta, los planes y los formularios de Sumate muestran un camino corto como «Mi cuenta › Mis consultas». En el celular queda un único link para volver al nivel anterior.',
            en: 'Listings, destinations, My account, plans and the Join forms show a short trail such as "My account › My inquiries". On mobile there is a single link back to the previous level.',
            pt: 'As fichas, os destinos, Minha conta, os planos e os formulários de Participe mostram um caminho curto como «Minha conta › Minhas consultas». No celular há um único link para voltar ao nível anterior.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4791
    {
        id: '2026-11-25-mi-cuenta-phone-field-vip-lock',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['USER'],
        title: {
            es: 'Teléfono más claro al editar tu perfil y un aviso VIP más ordenado',
            en: 'Clearer phone field when editing your profile and a tidier VIP notice',
            pt: 'Telefone mais claro ao editar seu perfil e um aviso VIP mais organizado'
        },
        body: {
            es: 'Al editar tu perfil, el teléfono es un solo campo con el país y el número juntos, y el «🇦🇷 +54» se ve entero. En Historial y Alertas, lo exclusivo para VIP muestra un único candado con el aviso de Turista VIP.',
            en: 'When editing your profile, the phone is a single field with the country and number together, and "🇦🇷 +54" shows in full. In History and Alerts, VIP-only content shows a single lock with the Tourist VIP notice.',
            pt: 'Ao editar seu perfil, o telefone é um único campo com o país e o número juntos, e o «🇦🇷 +54» aparece inteiro. Em Histórico e Alertas, o que é exclusivo para VIP mostra um único cadeado com o aviso de Turista VIP.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4782, #4791
    {
        id: '2026-11-25-public-buttons-vip-price-alert',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Botones más simples y una alerta de precio que explica el plan VIP',
            en: 'Simpler buttons and a price alert that explains the VIP plan',
            pt: 'Botões mais simples e um alerta de preço que explica o plano VIP'
        },
        body: {
            es: 'Los botones de ingreso, registro, «Consultar» y Sumate ahora son de un solo color naranja. «Avisame si baja el precio» abre una ventana que explica Hospeda VIP, y en la ficha el botón dice «Ver conversación» si ya consultaste.',
            en: 'The login, sign-up, "Inquire" and Join buttons are now a single flat orange. "Notify me if the price drops" opens a window explaining Hospeda VIP, and on a listing the button reads "View conversation" if you already inquired.',
            pt: 'Os botões de entrar, cadastro, «Consultar» e Participe agora são de um único laranja. «Avise-me se o preço baixar» abre uma janela que explica o Hospeda VIP, e na ficha o botão diz «Ver conversa» se você já consultou.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4792
    {
        id: '2026-11-25-listing-whatsapp-official-logo',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Las fichas muestran el logo oficial de WhatsApp en todos sus botones',
            en: 'Listings show the official WhatsApp logo on every button',
            pt: 'As fichas mostram o logo oficial do WhatsApp em todos os botões'
        },
        body: {
            es: 'En la ficha de un alojamiento, el bloque de contacto y el lateral ahora usan el mismo logo oficial de WhatsApp que la barra del celular, así que el botón se reconoce igual en toda la página.',
            en: 'On an accommodation page, the contact block and the sidebar now use the same official WhatsApp logo as the mobile bar, so the button looks the same across the whole page.',
            pt: 'Na ficha de uma hospedagem, o bloco de contato e a lateral agora usam o mesmo logo oficial do WhatsApp que a barra do celular, então o botão é reconhecido igual em toda a página.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4746
    {
        id: '2026-11-24-site-shows-new-version-after-update',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Después de cada actualización, la web muestra la versión nueva en minutos',
            en: 'After each update, the site shows the new version within minutes',
            pt: 'Depois de cada atualização, o site mostra a versão nova em minutos'
        },
        body: {
            es: 'Antes, tras publicar una versión nueva, algunas páginas podían seguir mostrando la anterior hasta una hora. Ahora las páginas se actualizan pocos minutos después de cada publicación, sin que nadie tenga que hacer nada.',
            en: 'Previously, after a new version went live, some pages could keep showing the old one for up to an hour. Now pages update a few minutes after each release, with nobody having to do anything.',
            pt: 'Antes, depois de publicar uma versão nova, algumas páginas podiam continuar mostrando a anterior por até uma hora. Agora as páginas se atualizam poucos minutos depois de cada publicação, sem que ninguém precise fazer nada.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4719, #4723
    {
        id: '2026-11-23-campaign-attribution-umami',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Ahora se ve de dónde vienen las visitas: mails, compartidos, QR y presentaciones',
            en: 'You can now see where visits come from: emails, shares, QR codes and presentations',
            pt: 'Agora dá para ver de onde vêm as visitas: e-mails, compartilhamentos, QR e apresentações'
        },
        body: {
            es: 'Los links de los mails, los botones de compartir, los QR impresos (incluido el del certificado de experiencias) y los links cortos de las presentaciones llevan su origen. En Umami, el tablero «Attribution» muestra las visitas por fuente, medio y campaña, y cuántas terminan en registro o contacto.',
            en: 'Links in emails, share buttons, printed QR codes (including the experience certificate) and the short presentation links now carry their origin. In Umami, the "Attribution" board shows visits by source, medium and campaign, and how many end in a sign-up or a contact.',
            pt: 'Os links dos e-mails, os botões de compartilhar, os QR impressos (incluindo o do certificado de experiências) e os links curtos das apresentações agora levam sua origem. No Umami, o painel «Attribution» mostra as visitas por fonte, meio e campanha, e quantas terminam em cadastro ou contato.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4714, #4715, #4718, #4720, #4735, #4737, #4739, #4747, #4754, #4755, #4758, #4759, #4766, #4781, #4784
    {
        id: '2026-11-23-listing-pages-easier-to-browse',
        publishedAt: 'on-promotion',
        highlight: false,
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
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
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
    // origin: #4743
    {
        id: '2026-11-24-declined-payment-plan-and-restart',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Si te rechazan el primer pago, te decimos qué plan intentaste contratar y podés empezar de nuevo',
            en: 'If your first payment is declined, we tell you which plan you tried to buy and you can start over',
            pt: 'Se o seu primeiro pagamento for recusado, informamos qual plano você tentou contratar e você pode começar de novo'
        },
        body: {
            es: 'El email de pago rechazado ahora nombra el plan que intentaste contratar. Y cuando ya pasó el plazo para reintentar, «Mi cuenta → Suscripción» te muestra un aviso con «Empezar de nuevo» para elegir un plan otra vez.',
            en: 'The declined-payment email now names the plan you tried to buy. And once the retry window has passed, "My account → Subscription" shows a notice with "Start over" so you can choose a plan again.',
            pt: 'O e-mail de pagamento recusado agora informa o plano que você tentou contratar. E, quando o prazo para tentar novamente já passou, «Minha conta → Assinatura» mostra um aviso com «Começar de novo» para escolher um plano outra vez.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4687
    {
        id: '2026-11-22-close-account-blocked-by-charge-message',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Dar de baja una cuenta que todavía se puede cobrar te dice qué falta',
            en: 'Closing an account that can still be charged now tells you what is missing',
            pt: 'Encerrar uma conta que ainda pode ser cobrada agora diz o que falta'
        },
        body: {
            es: 'Si intentás dar de baja una cuenta con una suscripción que todavía puede cobrar, el panel te avisa que primero hay que cancelarla, en lugar de mostrar un error genérico.',
            en: 'If you try to close an account that still has a subscription that can be charged, the panel tells you to cancel it first instead of showing a generic error.',
            pt: 'Se você tentar encerrar uma conta com uma assinatura que ainda pode ser cobrada, o painel avisa que é preciso cancelá-la primeiro, em vez de mostrar um erro genérico.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4713
    {
        id: '2026-11-23-faster-mobile-home',
        publishedAt: 'on-promotion',
        highlight: false,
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
    // origin: #4708
    {
        id: '2026-11-23-addon-analytics-events',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Las métricas ahora cuentan los complementos',
            en: 'Analytics now track add-ons',
            pt: 'As métricas agora contam os complementos'
        },
        body: {
            es: 'Las compras, cobros, rechazos y bajas de complementos ya se registran en las métricas de la plataforma como eventos propios, separados de los de la suscripción principal.',
            en: "Add-on purchases, charges, declines and cancellations are now recorded in platform analytics as their own events, kept apart from the main subscription's.",
            pt: 'Compras, cobranças, recusas e cancelamentos de complementos agora são registrados nas métricas da plataforma como eventos próprios, separados dos da assinatura principal.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4696
    {
        id: '2026-11-23-admin-late-manual-payment-preview',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Pago manual tardío: antes de registrarlo ves qué devuelve',
            en: 'Late manual payment: see what it brings back before you record it',
            pt: 'Pagamento manual atrasado: veja o que ele devolve antes de registrar'
        },
        body: {
            es: 'En el detalle de una suscripción suspendida, la sección **Cuotas declaradas impagas** te deja registrar una transferencia que llegó tarde. Antes de confirmar te muestra qué período paga, qué vuelve a publicarse y qué no.',
            en: "On a suspended subscription's detail, the **Unpaid installments** section lets you record a transfer that arrived late. Before you confirm, it shows which period it pays, what comes back online and what does not.",
            pt: 'No detalhe de uma assinatura suspensa, a seção **Parcelas declaradas não pagas** permite registrar uma transferência que chegou atrasada. Antes de confirmar, mostra qual período ela paga, o que volta a ser publicado e o que não.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4693
    {
        id: '2026-11-22-admin-stuck-refunds-list',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Las devoluciones trabadas aparecen en una lista',
            en: 'Stuck refunds now show up in a list',
            pt: 'Os reembolsos travados agora aparecem em uma lista'
        },
        body: {
            es: 'En **Facturación › Conciliación › Devoluciones propuestas** ahora ves las devoluciones confirmadas que quedaron esperando a Mercado Pago, cada una con la acción sugerida. Un clic la deja elegida en el formulario que corresponde: ya no hace falta pegar su ID.',
            en: 'Under **Billing › Reconciliation › Proposed refunds** you now see confirmed refunds still waiting on Mercado Pago, each with its suggested action. One click picks it in the matching form, so you no longer paste its ID.',
            pt: 'Em **Faturamento › Conciliação › Reembolsos propostos** agora você vê os reembolsos confirmados que ficaram esperando o Mercado Pago, cada um com a ação sugerida. Um clique o deixa escolhido no formulário certo: não é mais preciso colar o ID.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4684
    {
        id: '2026-11-22-refunds-runbook-points-to-remainder-settlement',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'El manual de devoluciones ahora te lleva a «Asentar el resto»',
            en: 'The refunds manual now points you to "Settle the remainder"',
            pt: 'O manual de reembolsos agora leva você a «Registrar o restante»'
        },
        body: {
            es: 'Cuando Mercado Pago acepta una devolución sólo en parte, el manual de devoluciones explica paso a paso cómo cerrarla con «Asentar el resto de una devolución desde el panel de MP», en Facturación, Conciliación, Devoluciones.',
            en: 'When Mercado Pago accepts a refund only in part, the refunds manual now explains step by step how to close it with "Settle the remainder of a refund from the MP panel", under Billing, Reconciliation, Refunds.',
            pt: 'Quando o Mercado Pago aceita um reembolso apenas em parte, o manual de reembolsos agora explica passo a passo como encerrá-lo com «Registrar o restante de um reembolso pelo painel do MP», em Faturamento, Conciliação, Reembolsos.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4680
    {
        id: '2026-11-22-help-center-easier-to-browse',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER', 'SPONSOR'],
        title: {
            es: 'La ayuda de Mi cuenta es más fácil de recorrer',
            en: 'Help in My account is easier to browse',
            pt: 'A ajuda de Minha conta ficou mais fácil de navegar'
        },
        body: {
            es: 'En **Ayuda** las pestañas entran en una sola fila en el celular, el buscador tiene botón y ejemplo, y te avisa cuando no encuentra nada. Al tocar una sección del índice saltás justo a ella, y cada artículo te dice a qué página de tu cuenta ir.',
            en: 'In **Help** the tabs fit on one row on your phone, the search box has a button and an example, and it tells you when it finds nothing. Tapping a section in the index takes you right to it, and each article tells you which page of your account to go to.',
            pt: 'Em **Ajuda** as abas cabem em uma só linha no celular, a busca tem botão e exemplo, e avisa quando não encontra nada. Ao tocar uma seção do índice você vai direto a ela, e cada artigo diz para qual página da sua conta ir.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4658, #4659, #4662
    {
        id: '2026-11-21-email-previewer-and-unified-layout',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Previsualizá todos los correos del sistema desde el panel',
            en: 'Preview every system email from the panel',
            pt: 'Visualize todos os e-mails do sistema pelo painel'
        },
        body: {
            es: 'En Plataforma → Emails ves todos los correos que manda Hospeda, con datos de ejemplo: el asunto, el cuerpo y el texto plano, en ancho de escritorio o de celular. Podés buscar, filtrar por área y cambiar de escenario. Además, todos los correos comparten ahora un mismo diseño, con el logo y los colores de la marca.',
            en: 'In Platform → Emails you see every email Hospeda sends, with sample data: the subject, the body and the plain text, at desktop or mobile width. You can search, filter by area and switch scenarios. All emails now also share one design, with the logo and the brand colors.',
            pt: 'Em Plataforma → Emails você vê todos os e-mails que o Hospeda envia, com dados de exemplo: o assunto, o corpo e o texto simples, na largura de computador ou de celular. Você pode buscar, filtrar por área e trocar de cenário. Além disso, todos os e-mails agora compartilham um mesmo design, com o logo e as cores da marca.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4414
    {
        id: '2026-11-16-owners-can-downgrade-their-plan',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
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
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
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
    // origin: #4645
    {
        id: '2026-11-21-settle-remainder-other-refund-waiting',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: '«Asentar el resto» ya no cuenta dos veces un reembolso de Mercado Pago',
            en: '«Settle the remainder» no longer counts a Mercado Pago refund twice',
            pt: '«Registrar o restante» não conta mais duas vezes um reembolso do Mercado Pago'
        },
        body: {
            es: 'En **Devoluciones propuestas**, si otra devolución del mismo pago todavía espera la respuesta de Mercado Pago, «Asentar el resto» lo rechaza y te explica por qué, en tu idioma. Así un mismo reembolso no queda registrado en dos devoluciones.',
            en: 'In **Proposed refunds**, if another refund of the same payment is still waiting for Mercado Pago to answer, «Settle the remainder» refuses it and tells you why, in your language. That way the same refund is never recorded on two refunds.',
            pt: 'Em **Reembolsos propostos**, se outro reembolso do mesmo pagamento ainda espera a resposta do Mercado Pago, «Registrar o restante» recusa e explica o motivo, no seu idioma. Assim o mesmo reembolso não fica registrado em dois reembolsos.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4646
    {
        id: '2026-11-21-two-tabs-expired-purchase-retry',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Reintentar una compra de destaque vencida desde dos pestañas ya no da error',
            en: 'Retrying an expired highlight purchase from two tabs no longer fails',
            pt: 'Tentar de novo uma compra de destaque vencida em duas abas não dá mais erro'
        },
        body: {
            es: 'Si se te venció el link de pago de un destaque y lo reintentás desde dos pestañas a la vez, las dos te llevan al mismo pago de Mercado Pago, en lugar de que una muestre un error.',
            en: 'If the payment link for a highlight expired and you retry it from two tabs at once, both take you to the same Mercado Pago payment instead of one showing an error.',
            pt: 'Se o link de pagamento de um destaque venceu e você tenta de novo em duas abas ao mesmo tempo, as duas levam ao mesmo pagamento do Mercado Pago, em vez de uma mostrar um erro.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4634
    {
        id: '2026-11-20-unlimited-favorites-shown-as-unlimited',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Tus favoritos sin límite ahora se muestran como «ilimitado»',
            en: 'Your unlimited favorites now show as «unlimited»',
            pt: 'Seus favoritos sem limite agora aparecem como «ilimitado»'
        },
        body: {
            es: 'Si tu plan de propietario te da los beneficios de Turista VIP, tu plan y el asistente muestran los favoritos y las alertas de precio como «ilimitado», en lugar de un número enorme sin sentido.',
            en: 'If your owner plan gives you Tourist VIP benefits, your plan and the assistant now show favorites and price alerts as «unlimited» instead of a huge meaningless number.',
            pt: 'Se o seu plano de proprietário dá os benefícios do Turista VIP, o seu plano e o assistente mostram os favoritos e os alertas de preço como «ilimitado», em vez de um número enorme sem sentido.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4629
    {
        id: '2026-11-20-screens-translated-on-first-load',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Las pantallas se ven traducidas desde la primera carga',
            en: 'Screens now show translated from the first load',
            pt: 'As telas aparecem traduzidas desde o primeiro carregamento'
        },
        body: {
            es: 'Al abrir Hospeda por primera vez en inglés o en portugués, las pantallas y el aviso de cookies ya aparecen en tu idioma, sin textos sueltos ni español de por medio. Además, la hora del aviso de suscripción pendiente se muestra con un solo punto.',
            en: 'When you open Hospeda for the first time in English or Portuguese, screens and the cookie notice now appear in your language, with no stray text or Spanish in between. Also, the time in the pending subscription notice now shows a single period.',
            pt: 'Ao abrir o Hospeda pela primeira vez em inglês ou em português, as telas e o aviso de cookies já aparecem no seu idioma, sem textos soltos nem espanhol no meio. Além disso, o horário do aviso de assinatura pendente aparece com um único ponto.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4631, #4632, #4620
    {
        id: '2026-11-20-owner-plans-show-tourist-vip-benefits',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Los planes para propietarios muestran los beneficios de Turista VIP',
            en: 'Owner plans now show their Tourist VIP benefits',
            pt: 'Os planos para proprietários mostram os benefícios do Turista VIP'
        },
        body: {
            es: 'En la comparativa de planes de alojamiento, locales y experiencias, cada plan para propietarios muestra los beneficios de Turista VIP que incluye, como favoritos sin límite, colecciones de viaje y más consultas con IA.',
            en: 'In the plan comparison for accommodations, venues and experiences, each owner plan now shows the Tourist VIP benefits it includes, such as unlimited favorites, travel collections and more AI queries.',
            pt: 'Na comparação de planos de hospedagens, locais e experiências, cada plano para proprietários mostra os benefícios do Turista VIP que inclui, como favoritos sem limite, coleções de viagem e mais consultas de IA.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4594, #4543, #4550, #4607, #4609
    {
        id: '2026-11-19-venue-pro-premium-promotions',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['VENUE_OWNER'],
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
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['VENUE_OWNER'],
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
    // origin: #4592
    {
        id: '2026-11-19-admin-partner-page-updates-right-away',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Los cambios de un aliado se ven enseguida en su ficha pública',
            en: "A partner's changes show up right away on its public page",
            pt: 'As mudanças de um parceiro aparecem logo na sua página pública'
        },
        body: {
            es: 'Si cambiás el tipo de un aliado o renombrás un tipo de aliado desde el panel, su ficha pública muestra la etiqueta nueva en segundos, en lugar de seguir mostrando la anterior durante varios minutos.',
            en: "If you change a partner's type or rename a partner type from the panel, its public page shows the new label within seconds, instead of keeping the old one for several minutes.",
            pt: 'Se você mudar o tipo de um parceiro ou renomear um tipo de parceiro pelo painel, a página pública dele mostra o novo rótulo em segundos, em vez de continuar exibindo o antigo por vários minutos.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4551
    {
        id: '2026-11-19-partner-claim-warns-wrong-account',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'El link para reclamar tu Partner te avisa si entraste con otra cuenta',
            en: 'The link to claim your Partner warns you if you signed in with another account',
            pt: 'O link para reivindicar seu Partner avisa se você entrou com outra conta'
        },
        body: {
            es: 'Si abrís el link con una cuenta distinta a la del correo donde lo recibiste, lo ves antes de tocar nada y podés cerrar sesión y seguir con la cuenta correcta en un solo paso.',
            en: 'If you open the link with an account other than the one for the email where you received it, you see it before touching anything and can sign out and continue with the right account in one step.',
            pt: 'Se você abrir o link com uma conta diferente da do e-mail onde o recebeu, verá isso antes de tocar em qualquer coisa e poderá sair e continuar com a conta certa em um único passo.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4584
    {
        id: '2026-11-19-checkout-shows-promo-price',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Al confirmar tu suscripción ves el precio con tu código promocional',
            en: 'When you confirm your subscription you see the price with your promo code',
            pt: 'Ao confirmar sua assinatura você vê o preço com seu código promocional'
        },
        body: {
            es: 'Si ya canjeaste un código, la confirmación muestra lo que vas a pagar, con el precio de lista tachado y una línea con el código, cuántos cobros dura el descuento y cuánto pagás después.',
            en: 'If you already redeemed a code, the confirmation shows what you will pay, with the list price struck through and a line with the code, how many charges the discount lasts and what you pay afterwards.',
            pt: 'Se você já resgatou um código, a confirmação mostra quanto você vai pagar, com o preço de tabela riscado e uma linha com o código, por quantas cobranças dura o desconto e quanto você paga depois.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4585
    {
        id: '2026-11-19-queued-plan-change-stays-visible',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Mi suscripción te muestra cuándo cambia tu plan',
            en: 'My subscription shows when your plan changes',
            pt: 'Minha assinatura mostra quando seu plano muda'
        },
        body: {
            es: 'Si programaste un cambio a un plan más bajo, Mi suscripción muestra «Tu plan cambia el…» con la fecha, también cuando volvés a entrar o recargás la página.',
            en: 'If you scheduled a change to a lower plan, My subscription shows "Your plan changes on…" with the date, also when you come back or reload the page.',
            pt: 'Se você agendou uma troca para um plano menor, Minha assinatura mostra «Seu plano muda em…» com a data, também quando você volta ou recarrega a página.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4548
    {
        id: '2026-11-19-admin-restored-records-come-back-inactive',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Lo que restaurás en el admin vuelve inactivo, como estaba',
            en: 'What you restore in the admin comes back inactive, as it was',
            pt: 'O que você restaura no admin volta inativo, como estava'
        },
        body: {
            es: 'Si desactivás, eliminás y restaurás un tipo de partner, un grupo de categorías de proveedores o una categoría de rubro, ahora vuelve como INACTIVO y no como ACTIVO: conserva el estado que tenía. Lo mismo vale para amenities, características, categorías de puntos de interés, atracciones y etiquetas.',
            en: 'If you deactivate, delete and restore a partner type, a provider trade category group or a trade category, it now comes back as INACTIVE instead of ACTIVE: it keeps the state it had. The same applies to amenities, features, point of interest categories, attractions and tags.',
            pt: 'Se você desativar, excluir e restaurar um tipo de parceiro, um grupo de categorias de prestadores ou uma categoria de ofício, agora ele volta como INATIVO e não como ATIVO: mantém o estado que tinha. O mesmo vale para comodidades, características, categorias de pontos de interesse, atrações e etiquetas.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4552
    {
        id: '2026-11-19-reconciliation-prices-promos-at-charge-time',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'La conciliación ya no marca cobros de menos por promos agotadas',
            en: 'Reconciliation no longer flags undercharges for used-up promos',
            pt: 'A conciliação não marca mais cobranças a menos por promoções esgotadas'
        },
        body: {
            es: 'Cada cobro con promo queda registrado con la promo que estaba vigente en ese momento, así que la conciliación ya no reporta un cobro de menos cuando la promo se agotó después. Además, al encolar una baja de plan, la promo termina en ese momento, como avisa la pantalla del cliente.',
            en: 'Each charge with a promo is recorded with the promo that was in force at that moment, so reconciliation no longer reports an undercharge when the promo ran out later. Also, when a plan downgrade is queued, the promo ends right then, as the customer screen warns.',
            pt: 'Cada cobrança com promoção fica registrada com a promoção vigente naquele momento, então a conciliação não reporta mais uma cobrança a menos quando a promoção se esgotou depois. Além disso, ao agendar um downgrade de plano, a promoção termina nesse momento, como avisa a tela do cliente.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4553
    {
        id: '2026-11-19-unfinished-plan-change-stops-blocking',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Un cambio de plan que no terminaste ya no te traba la suscripción',
            en: 'A plan change you did not finish no longer blocks your subscription',
            pt: 'Uma troca de plano que você não terminou não trava mais sua assinatura'
        },
        body: {
            es: 'Si empezaste un cambio de plan y no completaste el pago, cuando ese intento vence o lo reiniciás tu suscripción vuelve a la normalidad: podés usar códigos promocionales y registrar pagos como siempre.',
            en: 'If you started a plan change and did not complete the payment, once that attempt expires or you start it again your subscription goes back to normal: you can use promo codes and payments are recorded as usual.',
            pt: 'Se você começou uma troca de plano e não concluiu o pagamento, quando essa tentativa vence ou você a reinicia sua assinatura volta ao normal: você pode usar códigos promocionais e os pagamentos são registrados como sempre.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4549
    {
        id: '2026-11-19-addon-purchase-errors-explained',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Si una compra de complemento no sale, te decimos por qué',
            en: 'If an add-on purchase fails, we tell you why',
            pt: 'Se a compra de um complemento não der certo, dizemos por quê'
        },
        body: {
            es: 'En **Comprar complementos**, cuando una compra no se puede hacer ves un mensaje claro en lugar de un código de error: por ejemplo, que necesitás un plan activo que lo permita, o que el complemento cambió y conviene recargar la página.',
            en: 'In **Buy add-ons**, when a purchase cannot go through you see a clear message instead of an error code: for example, that you need an active plan that allows it, or that the add-on changed and you should reload the page.',
            pt: 'Em **Comprar complementos**, quando uma compra não pode ser feita você vê uma mensagem clara em vez de um código de erro: por exemplo, que precisa de um plano ativo que o permita, ou que o complemento mudou e é melhor recarregar a página.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4531
    {
        id: '2026-11-19-active-addons-show-as-active',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Los complementos que ya tenés aparecen como «Activo»',
            en: 'Add-ons you already have show as «Active»',
            pt: 'Os complementos que você já tem aparecem como «Ativo»'
        },
        body: {
            es: 'En **Comprar complementos**, un complemento que ya tenés activo muestra la etiqueta «Activo» y no se puede volver a comprar. Si igual intentás comprarlo, te avisamos con un mensaje claro en lugar de un código de error.',
            en: 'In **Buy add-ons**, an add-on you already have active shows an «Active» label and cannot be bought again. If you still try to buy it, you get a clear message instead of an error code.',
            pt: 'Em **Comprar complementos**, um complemento que você já tem ativo mostra a etiqueta «Ativo» e não pode ser comprado de novo. Se mesmo assim tentar comprá-lo, você recebe uma mensagem clara em vez de um código de erro.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4474, #4532
    {
        id: '2026-11-17-assistant-refusals-link-to-the-fix',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Cuando tu asistente de IA no puede hacer algo, te deja el link para hacerlo vos',
            en: 'When your AI assistant cannot do something, it leaves you the link to do it yourself',
            pt: 'Quando seu assistente de IA não pode fazer algo, ele deixa o link para você fazer'
        },
        body: {
            es: 'Si le pedís al asistente algo que no puede hacer desde el chat, como cambiar el nombre de tu publicación o publicarla sin plan, ahora te responde con un link directo a la página de Hospeda donde lo resolvés: la sección exacta del editor, la página de planes o la parte de la ficha que falta completar. El link respeta el idioma de tu cuenta.',
            en: 'If you ask the assistant for something it cannot do from the chat, such as renaming your listing or publishing it without a plan, it now answers with a direct link to the Hospeda page where you can fix it: the exact editor section, the plans page or the part of the listing that is still missing. The link follows your account language.',
            pt: 'Se você pedir ao assistente algo que ele não pode fazer pelo chat, como mudar o nome do seu anúncio ou publicá-lo sem plano, agora ele responde com um link direto para a página do Hospeda onde você resolve: a seção exata do editor, a página de planos ou a parte do anúncio que falta preencher. O link respeita o idioma da sua conta.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4512
    {
        id: '2026-11-18-admin-trade-categories-restore-and-search',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Restaurá categorías de proveedores borradas y encontrá rubros más fácil',
            en: 'Restore deleted provider categories and find trades more easily',
            pt: 'Restaure categorias de fornecedores apagadas e encontre ramos com mais facilidade'
        },
        body: {
            es: 'En Categorías de proveedores, el interruptor «Mostrar borrados» te deja ver grupos y categorías borrados, con su etiqueta «Borrado» y un botón «Restaurar». Si el grupo de una categoría sigue borrado, te avisa que primero tenés que restaurar el grupo. En el formulario de proveedores, el selector de rubros ahora busca por palabras relacionadas, sin importar tildes ni mayúsculas, en español, inglés y portugués: «pozo» encuentra Destapaciones y desagotes y «aire» encuentra Climatización, y las coincidencias por nombre salen primero. Además, las listas de grupos y categorías ahora tienen un orden estable: peso del grupo, peso de la categoría y nombre.',
            en: 'In Provider categories, the «Show deleted» toggle lets you see deleted groups and categories, with a «Deleted» badge and a «Restore» button. If the group of a category is still deleted, it warns you that you need to restore the group first. In the provider form, the trade selector now searches by related words, ignoring accents and case, in Spanish, English and Portuguese: «pozo» finds Destapaciones y desagotes and «aire» finds Climatización, and name matches come first. The group and category lists also now have a stable order: group weight, category weight and name.',
            pt: 'Em Categorias de fornecedores, o interruptor «Mostrar apagados» permite ver grupos e categorias apagados, com o selo «Apagado» e um botão «Restaurar». Se o grupo de uma categoria ainda estiver apagado, o sistema avisa que você precisa restaurar o grupo primeiro. No formulário de fornecedores, o seletor de ramos agora busca por palavras relacionadas, sem diferenciar acentos nem maiúsculas, em espanhol, inglês e português: «pozo» encontra Destapaciones y desagotes e «aire» encontra Climatización, e as correspondências por nome aparecem primeiro. Além disso, as listas de grupos e categorias agora têm uma ordem estável: peso do grupo, peso da categoria e nome.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4491, #4476
    {
        id: '2026-11-17-assistant-creates-listing-drafts',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER', 'USER'],
        title: {
            es: 'Creá un borrador de tu alojamiento, comercio o experiencia conversando con tu asistente de IA',
            en: 'Create a draft of your accommodation, venue or experience by chatting with your AI assistant',
            pt: 'Crie um rascunho da sua hospedagem, comércio ou experiência conversando com seu assistente de IA'
        },
        body: {
            es: 'Contale al asistente qué querés publicar y te va pidiendo los datos de a uno, te muestra cómo va a quedar y recién crea el borrador cuando confirmás. Podés pegarle un link de Google Maps para la ubicación. El asistente nunca publica solo: cuando quieras publicar, te deja el link a la página donde lo hacés.',
            en: 'Tell the assistant what you want to list and it asks for the details one at a time, shows you a preview, and only creates the draft once you confirm. You can paste a Google Maps link for the location. The assistant never publishes on its own: when you want to publish, it leaves you the link to the page where you do it.',
            pt: 'Conte ao assistente o que você quer publicar e ele pede os dados um de cada vez, mostra uma prévia e só cria o rascunho quando você confirma. Você pode colar um link do Google Maps para a localização. O assistente nunca publica sozinho: quando você quiser publicar, ele deixa o link para a página onde você faz isso.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4483
    {
        id: '2026-11-18-ai-assistant-answers-photo-upload-help',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Tu asistente de IA ya sabe explicarte cómo cargar fotos en Hospeda',
            en: 'Your AI assistant can now explain how to upload photos on Hospeda',
            pt: 'Seu assistente de IA agora sabe explicar como enviar fotos na Hospeda'
        },
        body: {
            es: 'Si conectás el asistente de Claude con Hospeda y le preguntás «¿cómo subo fotos de mi ficha?», te responde con los pasos de Hospeda y links directos a la sección de fotos del editor de cada ficha. Si preguntás algo que no está en la ayuda, te comparte las preguntas frecuentes y el soporte, sin inventar pasos.',
            en: "If you connect the Claude assistant to Hospeda and ask «how do I upload photos to my listing?», it answers with Hospeda's own steps and direct links to the photos section of each listing's editor. If you ask something outside the help content, it shares the FAQ and support links without inventing steps.",
            pt: 'Se você conectar o assistente do Claude à Hospeda e perguntar «como envio fotos da minha ficha?», ele responde com os passos da Hospeda e links diretos para a seção de fotos do editor de cada ficha. Se você perguntar algo fora da ajuda, ele compartilha as perguntas frequentes e o suporte, sem inventar passos.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4578
    {
        id: '2026-11-19-provider-sees-which-host-declared-a-usage',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Como proveedor, ahora ves qué anfitrión registró cada uso de tu beneficio',
            en: 'As a provider, you now see which host registered each use of your benefit',
            pt: 'Como fornecedor, agora você vê qual anfitrião registrou cada uso do seu benefício'
        },
        body: {
            es: 'En tu ficha de proveedor, en la pestaña Usos, cada uso que registró un anfitrión muestra su nombre, así sabés a quién le confirmás o rechazás. Tu asistente de IA también te lo dice cuando le preguntás por tus usos.',
            en: 'In your provider page, under the Uses tab, every use a host registered shows their name, so you know whom you are confirming or rejecting. Your AI assistant also tells you when you ask about your uses.',
            pt: 'Na sua ficha de fornecedor, na aba Usos, cada uso que um anfitrião registrou mostra o nome dele, assim você sabe quem está confirmando ou recusando. Seu assistente de IA também informa quando você pergunta pelos seus usos.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4479
    {
        id: '2026-11-17-assistant-reads-your-reviews',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Preguntale a tu asistente de IA qué dicen las reseñas de tus publicaciones',
            en: 'Ask your AI assistant what the reviews of your listings say',
            pt: 'Pergunte ao seu assistente de IA o que dizem as avaliações dos seus anúncios'
        },
        body: {
            es: 'El asistente te lista las reseñas de tus alojamientos, comercios y experiencias, de la más nueva a la más vieja, con la calificación, el texto y si está aprobada, pendiente o rechazada. Podés filtrar por publicación, calificación, fecha o estado.',
            en: 'The assistant lists the reviews of your accommodations, venues and experiences, newest first, with the rating, the text and whether each one is approved, pending or rejected. You can filter by listing, rating, date or status.',
            pt: 'O assistente lista as avaliações das suas hospedagens, comércios e experiências, da mais nova para a mais antiga, com a nota, o texto e se cada uma está aprovada, pendente ou rejeitada. Você pode filtrar por anúncio, nota, data ou status.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4577
    {
        id: '2026-11-19-assistant-listing-location-and-amenities',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Tu asistente de IA ya sabe dónde queda tu publicación y qué comodidades tiene',
            en: 'Your AI assistant now knows where your listing is and what amenities it has',
            pt: 'Seu assistente de IA agora sabe onde fica seu anúncio e quais comodidades ele tem'
        },
        body: {
            es: 'Preguntale «¿qué características tiene mi alojamiento y dónde queda?» y te responde con la dirección, el destino y las comodidades y servicios por nombre, sin que tengas que buscarlos.',
            en: 'Ask it «what features does my listing have and where is it?» and it answers with the address, the destination and the amenities and services by name, without you having to look them up.',
            pt: 'Pergunte «quais características tem meu anúncio e onde fica?» e ele responde com o endereço, o destino e as comodidades e serviços pelo nome, sem que você precise procurar.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4478
    {
        id: '2026-11-17-assistant-amenities-by-category',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Tu asistente de IA ya puede revisar y cambiar los servicios de tu alojamiento por categoría',
            en: 'Your AI assistant can now review and change your listing amenities by category',
            pt: 'Seu assistente de IA agora pode revisar e alterar as comodidades da sua hospedagem por categoria'
        },
        body: {
            es: 'Con el asistente de IA conectado a Hospeda, podés ver los servicios y amenidades de tu alojamiento o comercio agrupados por categoría y con sus nombres en español. También podés agregar o quitar servicios de una categoría sin tocar el resto. El cambio se ve enseguida en el editor y en la página pública.',
            en: 'With the AI assistant connected to Hospeda, you can see the amenities of your accommodation or venue grouped by category and with Spanish labels. You can also add or remove amenities in one category without touching the rest. The change shows up right away in the editor and on the public page.',
            pt: 'Com o assistente de IA conectado ao Hospeda, você pode ver as comodidades da sua hospedagem ou estabelecimento agrupadas por categoria e com nomes em espanhol. Também pode adicionar ou remover comodidades de uma categoria sem mexer nas demais. A mudança aparece na hora no editor e na página pública.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4501, #4476
    {
        id: '2026-11-17-assistant-provider-search-and-benefit-usages',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Buscá proveedores y respondé usos de beneficios desde tu asistente de IA',
            en: 'Search providers and answer benefit usages from your AI assistant',
            pt: 'Busque fornecedores e responda usos de benefícios pelo seu assistente de IA'
        },
        body: {
            es: 'Preguntale al asistente por un proveedor, por ejemplo «plomeros con descuento», y te muestra los mismos proveedores del directorio, con su beneficio y contacto. También te lista los usos de beneficios pendientes y te deja confirmarlos o rechazarlos, siempre después de mostrarte qué va a hacer.',
            en: 'Ask the assistant for a provider, for example «plumbers with a discount», and it shows you the same providers as the directory, with their benefit and contact. It also lists your pending benefit usages and lets you confirm or reject them, always after showing you what it is about to do.',
            pt: 'Pergunte ao assistente por um fornecedor, por exemplo «encanadores com desconto», e ele mostra os mesmos fornecedores do diretório, com o benefício e o contato. Ele também lista os usos de benefícios pendentes e deixa você confirmá-los ou rejeitá-los, sempre depois de mostrar o que vai fazer.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4511
    {
        id: '2026-11-18-assistant-owner-summary',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Preguntale a tu asistente de IA «¿cómo vengo?» y recibí un resumen de tus publicaciones',
            en: 'Ask your AI assistant «how am I doing?» and get a summary of your listings',
            pt: 'Pergunte ao seu assistente de IA «como estou indo?» e receba um resumo dos seus anúncios'
        },
        body: {
            es: 'En una sola respuesta, el asistente te dice cuántas publicaciones tenés por tipo y en qué estado están, los números principales del período y lo que necesita tu atención: consultas sin responder, pedidos de arreglo y usos de beneficios pendientes, cada uno con el link para resolverlo.',
            en: 'In a single answer, the assistant tells you how many listings you have of each type and their status, the key numbers for the period, and what needs your attention: unanswered inquiries, fix requests and pending benefit usages, each with the link to handle it.',
            pt: 'Em uma única resposta, o assistente diz quantos anúncios você tem de cada tipo e em que estado estão, os números principais do período e o que precisa da sua atenção: consultas sem resposta, pedidos de ajuste e usos de benefícios pendentes, cada um com o link para resolver.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4523
    {
        id: '2026-11-18-admin-provider-lead-approval-categories',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Aprobar un lead de prestador ahora te avisa si no se pudo crear el proveedor',
            en: 'Approving a provider lead now tells you if the provider could not be created',
            pt: 'Aprovar um lead de prestador agora avisa se o fornecedor não pôde ser criado'
        },
        body: {
            es: 'En Leads de aliados, al aprobar un lead de prestador de servicios el diálogo lista los rubros que eligió el solicitante y marca los que están inactivos, eliminados o inexistentes. Si ninguno está activo, el lead se aprueba igual, pero te aparece un aviso amarillo con el motivo de que el proveedor no se creó. Esos leads muestran la etiqueta Proveedor no creado en el listado y un botón Crear proveedor: reactivá un rubro y reintentá desde ahí, sin que se vuelva a enviar el mail de aprobación.',
            en: 'In Partner leads, when you approve a service provider lead the dialog lists the categories the applicant chose and marks any that are inactive, deleted or missing. If none of them is active, the lead is still approved, but you get a yellow warning with the reason the provider was not created. Those leads show a Provider not created badge in the list and a Create provider button: reactivate a category and retry from there, without the approval email being sent again.',
            pt: 'Em Leads de parceiros, ao aprovar um lead de prestador de serviços o diálogo lista as categorias escolhidas pelo solicitante e marca as que estão inativas, excluídas ou inexistentes. Se nenhuma estiver ativa, o lead é aprovado mesmo assim, mas aparece um aviso amarelo com o motivo de o fornecedor não ter sido criado. Esses leads mostram o selo Fornecedor não criado na lista e um botão Criar fornecedor: reative uma categoria e tente de novo a partir dali, sem que o e-mail de aprovação seja enviado outra vez.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4514, #4526, #4532, #4535
    {
        id: '2026-11-18-assistant-activity-history',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER', 'USER'],
        title: {
            es: 'Mirá en tu cuenta todo lo que hizo tu asistente de IA',
            en: 'See in your account everything your AI assistant did',
            pt: 'Veja na sua conta tudo o que seu assistente de IA fez'
        },
        body: {
            es: 'En Mi cuenta › Asistentes de IA › Historial ves cada acción que hizo un asistente conectado con tu cuenta: qué hizo, sobre qué publicación, cuándo, desde qué asistente y si salió bien, fue rechazada o tuvo un error. Podés filtrar por resultado y elegir si mostrar también lo que solo miró. Nunca guardamos el texto de tus mensajes.',
            en: 'In My account › AI assistants › History you see every action an assistant connected to your account took: what it did, on which listing, when, from which assistant, and whether it worked, was refused or failed. You can filter by result and choose whether to also show what it only viewed. We never store the text of your messages.',
            pt: 'Em Minha conta › Assistentes de IA › Histórico você vê cada ação que um assistente conectado à sua conta realizou: o que fez, em qual anúncio, quando, de qual assistente e se deu certo, foi recusada ou teve erro. Você pode filtrar por resultado e escolher se também quer ver o que ele apenas consultou. Nunca guardamos o texto das suas mensagens.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4528
    {
        id: '2026-11-19-venue-event-ticket-link',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['VENUE_OWNER'],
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
    // origin: #4514, #4527
    {
        id: '2026-11-18-admin-assistant-activity-log',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['SUPER_ADMIN'],
        title: {
            es: 'Nuevo log en el admin con todo lo que hicieron los asistentes de IA',
            en: 'New admin log of everything the AI assistants did',
            pt: 'Novo log no admin com tudo o que os assistentes de IA fizeram'
        },
        body: {
            es: 'En Plataforma, la pantalla «Uso de asistentes IA» te muestra cada uso de los asistentes de IA de todas las cuentas, con usuario, asistente, herramienta, resultado y fecha. Podés filtrar por usuario, herramienta, resultado, asistente y rango de fechas. Solo lo ven los Super Admin.',
            en: 'In Platform, the «AI assistant activity» screen shows you every use of the AI assistants across all accounts, with user, assistant, tool, result and date. You can filter by user, tool, result, assistant and date range. Only Super Admins can see it.',
            pt: 'Em Plataforma, a tela «Uso de assistentes IA» mostra cada uso dos assistentes de IA de todas as contas, com usuário, assistente, ferramenta, resultado e data. Você pode filtrar por usuário, ferramenta, resultado, assistente e intervalo de datas. Só os Super Admins podem ver.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4500
    {
        id: '2026-11-18-plan-change-checkout-resume-or-cancel',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Podés retomar o cancelar un cambio de plan que dejaste a medias',
            en: 'You can resume or cancel a plan change you left halfway',
            pt: 'Você pode retomar ou cancelar uma mudança de plano que deixou pela metade'
        },
        body: {
            es: 'Si empezaste un cambio de plan y no terminaste el pago en Mercado Pago, Mi suscripción ahora te ofrece retomar ese mismo checkout o cancelar el cambio. Al cancelarlo, tu plan actual sigue igual y podés volver a cambiar de plan cuando quieras.',
            en: 'If you started a plan change and did not finish paying in Mercado Pago, My subscription now lets you resume that same checkout or cancel the change. When you cancel it, your current plan stays the same and you can change plans again whenever you want.',
            pt: 'Se você começou uma mudança de plano e não terminou o pagamento no Mercado Pago, Minha assinatura agora permite retomar esse mesmo checkout ou cancelar a mudança. Ao cancelar, seu plano atual continua igual e você pode mudar de plano de novo quando quiser.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4480, #4496
    {
        id: '2026-11-18-providers-multiple-trade-categories',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Los proveedores ahora muestran todos sus rubros',
            en: 'Providers now show all their trades',
            pt: 'Os fornecedores agora mostram todos os seus ramos'
        },
        body: {
            es: 'En el directorio de proveedores cada proveedor puede tener varios rubros, por ejemplo plomería y electricidad. Podés filtrar por más de un rubro a la vez y ves a todos los que ofrecen alguno de ellos.',
            en: 'In the provider directory each provider can have several trades, such as plumbing and electrical work. You can filter by more than one trade at once and see everyone who offers any of them.',
            pt: 'No diretório de fornecedores cada fornecedor pode ter vários ramos, por exemplo encanamento e elétrica. Você pode filtrar por mais de um ramo ao mesmo tempo e ver todos que oferecem algum deles.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4447
    {
        id: '2026-11-17-venue-location-exception-request-from-editor',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['VENUE_OWNER'],
        title: {
            es: 'Pedí una excepción de dirección desde el editor de tu local',
            en: 'Request an address exception from your venue editor',
            pt: 'Peça uma exceção de endereço no editor do seu local'
        },
        body: {
            es: 'Si la dirección que cargás ya la usa otra ficha tuya publicada, el editor te muestra el botón «Pedir una excepción». Escribís el motivo, enviás el pedido y ves que quedó en revisión. Antes el botón de enviar no hacía nada.',
            en: 'If the address you enter is already used by another published listing of yours, the editor shows a "Request an exception" button. Write your reason, send the request and see it is under review. Before, the send button did nothing.',
            pt: 'Se o endereço que você informa já é usado por outra ficha sua publicada, o editor mostra o botão «Pedir uma exceção». Escreva o motivo, envie o pedido e veja que ele ficou em análise. Antes, o botão de enviar não fazia nada.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4449
    {
        id: '2026-11-17-venue-address-errors-translated-field-names',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['VENUE_OWNER'],
        title: {
            es: 'Los errores de la dirección del local ahora se entienden',
            en: 'Venue address errors now read clearly',
            pt: 'Os erros do endereço do local agora são claros'
        },
        body: {
            es: 'Si te equivocás al cargar la dirección, por ejemplo con una calle de una sola letra, el campo marcado dice qué corregir con el nombre del campo traducido, como «La calle debe tener al menos 2 caracteres». Antes aparecía el nombre interno del campo.',
            en: 'If you make a mistake entering the address, such as a one-letter street, the marked field now tells you what to fix with a translated field name, like "The street must be at least 2 characters". Before, it showed the internal field name.',
            pt: 'Se você errar ao informar o endereço, por exemplo com uma rua de uma só letra, o campo marcado diz o que corrigir com o nome do campo traduzido, como «A rua deve ter pelo menos 2 caracteres». Antes aparecia o nome interno do campo.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4446
    {
        id: '2026-11-17-removed-venue-address-leaves-duplicates-list',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Al quitar la dirección de un local, sale de la lista de direcciones repetidas',
            en: 'Removing a venue address takes it off the repeated-address list',
            pt: 'Ao remover o endereço de um local, ele sai da lista de endereços repetidos'
        },
        body: {
            es: 'Cuando vaciás la dirección de un local desde el panel, la ficha deja de figurar en el listado de direcciones repetidas y libera esa dirección. Antes seguía apareciendo aunque ya no tuviera dirección.',
            en: 'When you clear a venue address from the panel, the listing no longer appears in the repeated-address list and frees that address. Before, it kept showing up even with no address.',
            pt: 'Quando você limpa o endereço de um local pelo painel, a ficha deixa de aparecer na lista de endereços repetidos e libera esse endereço. Antes continuava aparecendo mesmo sem endereço.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4450
    {
        id: '2026-11-17-admin-ai-conversations-list-shows-content',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'El listado de conversaciones del chat IA muestra mensajes y primera pregunta',
            en: 'The AI chat conversations list shows message count and first question',
            pt: 'A lista de conversas do chat com IA mostra mensagens e primeira pergunta'
        },
        body: {
            es: 'En Conversaciones del chat IA, cada fila trae la cantidad real de mensajes y la primera pregunta con los datos personales ya ocultos. Además, el rubro se llama «Comer y salir» en lugar de «Espacio». Antes los mensajes figuraban en 0 y la pregunta salía vacía.',
            en: 'In AI chat conversations, each row now shows the real message count and the first question with personal data already hidden. The vertical is also called "Eat and go out" instead of "Space". Before, messages showed 0 and the question was empty.',
            pt: 'Em Conversas do chat com IA, cada linha traz a quantidade real de mensagens e a primeira pergunta com os dados pessoais já ocultos. Além disso, o segmento se chama «Comer e sair» em vez de «Espaço». Antes as mensagens apareciam como 0 e a pergunta saía vazia.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4455
    {
        id: '2026-11-17-ai-questions-hidden-contact-data-readable',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Los datos de contacto ocultos en las preguntas a la IA se leen bien',
            en: 'Hidden contact data in AI questions now reads clearly',
            pt: 'Os dados de contato ocultos nas perguntas à IA agora são legíveis'
        },
        body: {
            es: 'En el panel «Preguntas a la IA» y en el mail semanal, el mail y el teléfono que dejó un visitante aparecen como «[email oculto]» y «[teléfono oculto]», en tu idioma. Antes se veían marcadores técnicos como «[REDACTED_EMAIL]».',
            en: 'In the "AI questions" panel and the weekly email, the email and phone a visitor left now appear as "[email hidden]" and "[phone hidden]", in your language. Before, you saw technical markers like "[REDACTED_EMAIL]".',
            pt: 'No painel «Perguntas à IA» e no e-mail semanal, o e-mail e o telefone que um visitante deixou aparecem como «[e-mail oculto]» e «[telefone oculto]», no seu idioma. Antes você via marcadores técnicos como «[REDACTED_EMAIL]».'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4448
    {
        id: '2026-11-17-addon-purchase-rejected-clear-message-retry',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Si Mercado Pago rechaza un complemento, el mensaje es claro y podés reintentar',
            en: 'If Mercado Pago rejects an add-on, the message is clear and you can retry',
            pt: 'Se o Mercado Pago recusar um complemento, a mensagem é clara e você pode tentar de novo'
        },
        body: {
            es: 'Cuando Mercado Pago no acepta los datos de la compra de un complemento, ves el mensaje en tu idioma con lo que tenés que corregir, y podés volver a intentar enseguida. Antes el mensaje salía en inglés y el pedido podía quedar trabado.',
            en: 'When Mercado Pago does not accept the details of an add-on purchase, you see the message in your language saying what to fix, and you can try again right away. Before, the message was in English and the order could get stuck.',
            pt: 'Quando o Mercado Pago não aceita os dados da compra de um complemento, você vê a mensagem no seu idioma dizendo o que corrigir e pode tentar de novo imediatamente. Antes a mensagem saía em inglês e o pedido podia ficar travado.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4457
    {
        id: '2026-11-17-ai-search-keeps-every-filter',
        publishedAt: 'on-promotion',
        highlight: false,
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
    // origin: #4469
    {
        id: '2026-11-17-reset-password-with-another-session-open',
        publishedAt: 'on-promotion',
        highlight: false,
        title: {
            es: 'Te avisamos si tenés otra sesión abierta al iniciar sesión o cambiar la contraseña',
            en: 'We let you know when another session is open as you sign in or reset a password',
            pt: 'Avisamos se houver outra sessão aberta ao entrar ou redefinir a senha'
        },
        body: {
            es: 'Si ya tenés una sesión abierta, la pantalla de ingreso te muestra con qué cuenta estás y te deja seguir o usar otra cuenta. Y si cambiás la contraseña de otra cuenta, al terminar te ofrece cerrar la sesión actual para entrar con la nueva.',
            en: 'If you already have a session open, the sign-in screen shows which account you are using and lets you continue or use another account. And if you reset the password of a different account, when you finish it offers to sign out of the current session so you can sign in with the new one.',
            pt: 'Se você já tem uma sessão aberta, a tela de entrada mostra com qual conta você está e permite continuar ou usar outra conta. E se você redefinir a senha de outra conta, ao terminar ela oferece encerrar a sessão atual para entrar com a nova.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4423, #4444, #4464
    {
        id: '2026-11-16-plan-change-from-my-subscription-checkout',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Cambiar de plan desde Mi suscripción te lleva directo al checkout',
            en: 'Changing plans from My subscription takes you straight to checkout',
            pt: 'Mudar de plano em Minha assinatura leva você direto ao checkout'
        },
        body: {
            es: 'Al pasar a un plan superior desde Mi suscripción, ahora llegás al checkout de Mercado Pago con tu correo de pagador ya cargado. Tu plan actual sigue hasta que autorices, y lo que ya pagaste se convierte en días de crédito antes del primer cobro del plan nuevo.',
            en: 'When you upgrade to a higher plan from My subscription, you now land on the Mercado Pago checkout with your payer email already filled in. Your current plan stays until you authorize, and what you have already paid is converted into credit days before the first charge of the new plan.',
            pt: 'Ao passar para um plano superior em Minha assinatura, agora você chega ao checkout do Mercado Pago com o seu e-mail de pagador já preenchido. Seu plano atual continua até que você autorize, e o que você já pagou é convertido em dias de crédito antes da primeira cobrança do novo plano.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4423
    {
        id: '2026-11-16-admin-plan-change-checkout-link',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Cambiar el plan de un cliente desde el panel ya genera el checkout',
            en: "Changing a customer's plan from the panel now generates the checkout",
            pt: 'Alterar o plano de um cliente pelo painel agora gera o checkout'
        },
        body: {
            es: 'Al cambiar el plan de una suscripción desde el panel, ahora obtenés el enlace de autorización para enviarle al cliente, con la fecha del primer cobro y los días de crédito. El plan actual sigue vigente hasta que el cliente autorice.',
            en: "When you change a subscription's plan from the panel, you now get the authorization link to send to the customer, with the first charge date and the credit days. The current plan stays in effect until the customer authorizes.",
            pt: 'Ao alterar o plano de uma assinatura pelo painel, agora você obtém o link de autorização para enviar ao cliente, com a data da primeira cobrança e os dias de crédito. O plano atual continua vigente até que o cliente autorize.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4424
    {
        id: '2026-11-16-plan-change-replaced-subscription-shown',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Después de cambiar de plan, ves claro cuál es tu suscripción vigente',
            en: 'After changing plans, it is clear which subscription is current',
            pt: 'Depois de mudar de plano, fica claro qual é a sua assinatura vigente'
        },
        body: {
            es: 'Cuando cambiás de plan, tu suscripción anterior aparece como «Reemplazada por» el plan nuevo, sin acciones, hasta que se da de baja en la próxima hora. La nueva queda como la única activa.',
            en: 'When you change plans, your previous subscription appears as "Replaced by" the new plan, with no actions, until it is cancelled within the next hour. The new one remains the only active subscription.',
            pt: 'Quando você muda de plano, sua assinatura anterior aparece como «Substituída por» o novo plano, sem ações, até ser cancelada na próxima hora. A nova fica como a única ativa.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4463
    {
        id: '2026-11-17-admin-plan-change-preview-names-and-date',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'La vista previa de cambio de plan muestra los planes y la fecha',
            en: 'The plan change preview shows the plans and the date',
            pt: 'A pré-visualização da mudança de plano mostra os planos e a data'
        },
        body: {
            es: 'Al previsualizar un cambio de plan desde el admin, los planes aparecen con su nombre en español y, si es una baja, se ve la fecha en que entra en vigencia (por ejemplo 01/12/2026). Si la suscripción no está activa, el mensaje dice «La suscripción no está activa.».',
            en: 'When you preview a plan change from the admin, the plans appear with their names in Spanish and, for a downgrade, you see the date it takes effect (for example 01/12/2026). If the subscription is not active, the message says "La suscripción no está activa.".',
            pt: 'Ao pré-visualizar uma mudança de plano no admin, os planos aparecem com o nome em espanhol e, no caso de um downgrade, você vê a data em que ele entra em vigor (por exemplo 01/12/2026). Se a assinatura não estiver ativa, a mensagem diz «La suscripción no está activa.».'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4452
    {
        id: '2026-11-17-promo-code-valid-through-end-of-end-date',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Un código promocional vale hasta el final de su fecha de cierre',
            en: 'A promo code stays valid through the end of its end date',
            pt: 'Um código promocional vale até o fim da sua data de término'
        },
        body: {
            es: 'Si un código promocional termina el día D, sigue siendo válido hasta el final de ese día en hora de Argentina, y la lista muestra la fecha D.',
            en: 'If a promo code ends on day D, it stays valid through the end of that day in Argentina time, and the list shows date D.',
            pt: 'Se um código promocional termina no dia D, ele continua válido até o fim desse dia no horário da Argentina, e a lista mostra a data D.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4460
    {
        id: '2026-11-17-manual-partner-installment-saves-note',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'La cuota manual de un Partner guarda tu nota',
            en: 'A manual Partner installment saves your note',
            pt: 'A parcela manual de um Partner guarda a sua nota'
        },
        body: {
            es: 'Al registrar una cuota manual de un Partner, la nota o referencia del comprobante que escribís (por ejemplo, una nota de transferencia) queda guardada junto con la cuota.',
            en: 'When you record a manual Partner installment, the note or proof reference you type (for example, a transfer note) is saved with the installment.',
            pt: 'Ao registrar uma parcela manual de um Partner, a nota ou referência do comprovante que você escreve (por exemplo, uma nota de transferência) fica salva junto com a parcela.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4468
    {
        id: '2026-11-17-partner-claim-link-creates-or-links-account',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['SPONSOR'],
        title: {
            es: 'Reclamar un Partner desde el link del correo es más simple',
            en: 'Claiming a Partner from the email link is simpler',
            pt: 'Reivindicar um Partner pelo link do e-mail ficou mais simples'
        },
        body: {
            es: 'Con una cuenta nueva, se crea ya verificada y queda vinculada al Partner en un solo paso. Si ya tenés cuenta, iniciás sesión y lo reclamás. Si el link no es válido, la pantalla dice «No encontramos este Partner».',
            en: 'With a new account, it is created already verified and linked to the Partner in a single step. If you already have an account, you sign in and claim it. If the link is not valid, the screen says "No encontramos este Partner".',
            pt: 'Com uma conta nova, ela é criada já verificada e vinculada ao Partner em um único passo. Se você já tem conta, entra e reivindica o Partner. Se o link não for válido, a tela diz «No encontramos este Partner».'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4467
    {
        id: '2026-11-17-addon-names-in-page-language',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Los add-ons se ven con su nombre en el idioma de la página',
            en: 'Add-ons show their name in the page language',
            pt: 'Os add-ons aparecem com o nome no idioma da página'
        },
        body: {
            es: 'La tienda de add-ons y la tarjeta «Tus destaques recurrentes» muestran el nombre de cada add-on en el idioma de la página (español, inglés o portugués), portugués incluido.',
            en: 'The add-ons store and the "Tus destaques recurrentes" card show each add-on name in the page language (Spanish, English or Portuguese), Portuguese included.',
            pt: 'A loja de add-ons e o cartão «Tus destaques recurrentes» mostram o nome de cada add-on no idioma da página (espanhol, inglês ou português), incluindo o português.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4440
    {
        id: '2026-11-17-temporary-courtesy-starts-at-next-charge',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Una cortesía temporal empieza en el próximo cobro',
            en: 'A temporary courtesy starts at the next charge',
            pt: 'Uma cortesia temporária começa na próxima cobrança'
        },
        body: {
            es: 'Una cortesía temporal de N meses ahora arranca en la fecha del próximo cobro, así que realmente saltea los próximos N cobros. La vista previa muestra la fecha de fin correcta.',
            en: 'A temporary courtesy of N months now starts at the next charge date, so it really skips the next N charges. The preview shows the correct end date.',
            pt: 'Uma cortesia temporária de N meses agora começa na data da próxima cobrança, então ela realmente pula as próximas N cobranças. A pré-visualização mostra a data de término correta.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4454
    {
        id: '2026-11-17-my-subscription-updates-right-away',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: '«Mi suscripción» se actualiza al instante',
            en: '"Mi suscripción" updates right away',
            pt: '«Mi suscripción» é atualizada na hora'
        },
        body: {
            es: 'Al pausar, reanudar o cancelar tu suscripción, la tarjeta se actualiza enseguida, sin recargar la página. Además, el diálogo de pausa ya no muestra un encabezado de add-ons vacío.',
            en: 'When you pause, resume or cancel your subscription, the card updates right away, without reloading the page. Also, the pause dialog no longer shows an empty add-ons header.',
            pt: 'Ao pausar, retomar ou cancelar a sua assinatura, o cartão é atualizado na hora, sem recarregar a página. Além disso, o diálogo de pausa não mostra mais um cabeçalho de add-ons vazio.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4461
    {
        id: '2026-11-17-payer-email-field-explains-mercado-pago',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'El campo de correo de pago explica con qué correo vas a pagar',
            en: 'The payer email field explains which email you will pay with',
            pt: 'O campo de e-mail de pagamento explica com qual e-mail você vai pagar'
        },
        body: {
            es: 'Al contratar un plan o comprar un add-on, el campo de correo aclara que es el correo con el que vas a pagar en Mercado Pago.',
            en: 'When you subscribe to a plan or buy an add-on, the email field explains that it is the email you will pay with in Mercado Pago.',
            pt: 'Ao contratar um plano ou comprar um add-on, o campo de e-mail explica que é o e-mail com o qual você vai pagar no Mercado Pago.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4453
    {
        id: '2026-11-17-addon-listing-picker-shows-name-and-status',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Al comprar un add-on ves el nombre y el estado de cada publicación',
            en: "When buying an add-on you see each listing's name and status",
            pt: 'Ao comprar um add-on você vê o nome e o status de cada publicação'
        },
        body: {
            es: 'Al comprar un add-on para una publicación, el selector muestra el nombre de cada una y su estado de publicación, en vez de un identificador.',
            en: "When buying an add-on for a listing, the picker shows each listing's name and publication status instead of an id.",
            pt: 'Ao comprar um add-on para uma publicação, o seletor mostra o nome de cada uma e o status de publicação, em vez de um identificador.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4432
    {
        id: '2026-11-17-url-import-keeps-capacity-and-address',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        title: {
            es: 'Importar desde una URL trae más datos de tu alojamiento',
            en: 'Importing from a URL brings in more of your property details',
            pt: 'Importar de uma URL traz mais dados da sua hospedagem'
        },
        body: {
            es: 'Cuando importás tu alojamiento desde la página de tu propio sitio, ahora se completan también la cantidad de huéspedes, la dirección y el teléfono, además del nombre, el tipo y la descripción. Antes esos datos se podían perder sin aviso.',
            en: 'When you import your property from your own website, the number of guests, the address and the phone number are now filled in too, along with the name, type and description. Before, those details could be lost without warning.',
            pt: 'Quando você importa a sua hospedagem a partir do seu próprio site, agora também são preenchidos o número de hóspedes, o endereço e o telefone, além do nome, do tipo e da descrição. Antes esses dados podiam se perder sem aviso.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4392
    {
        id: '2026-11-17-partner-claim-only-with-application-email',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['SPONSOR', 'ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Un Partner sólo se reclama con la cuenta del correo de la solicitud',
            en: 'A Partner can only be claimed with the account for the application email',
            pt: 'Um Partner só pode ser reivindicado com a conta do e-mail da solicitação'
        },
        body: {
            es: 'El link para reclamar un Partner aprobado ahora funciona sólo con la cuenta del correo con el que se hizo la solicitud. Si lo abrís con otra cuenta, la pantalla te dice con qué cuenta iniciaste sesión y que entres con la correcta, o que escribas a Hospeda si querés administrarlo con otro correo.',
            en: 'The link to claim an approved Partner now works only with the account for the email address used in the application. If you open it with another account, the screen tells you which account you are signed in with and asks you to sign in with the right one, or to contact Hospeda if you want to manage it with a different email address.',
            pt: 'O link para reivindicar um Partner aprovado agora funciona só com a conta do e-mail usado na solicitação. Se você abrir com outra conta, a tela mostra com qual conta você entrou e pede para entrar com a conta certa, ou para falar com a Hospeda se quiser administrá-lo com outro e-mail.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4316
    {
        id: '2026-11-12-grace-emails-mention-scheduled-plan-change',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Los avisos de gracia te recuerdan tu cambio de plan programado',
            en: 'Grace-period emails remind you of your scheduled plan change',
            pt: 'Os avisos de carência lembram a sua mudança de plano agendada'
        },
        body: {
            es: 'Si tenés un cambio de plan programado y tu suscripción entra en período de gracia, el mail de inicio y los recordatorios te dicen a qué plan vas a pasar y desde qué fecha, para que no creas que el cambio se perdió. Sin cambio programado, los mails salen igual que siempre.',
            en: 'If you have a scheduled plan change and your subscription enters its grace period, the start email and the reminders tell you which plan you will move to and from which date, so you do not think the change was lost. With no scheduled change, the emails are the same as always.',
            pt: 'Se você tem uma mudança de plano agendada e a sua assinatura entra em período de carência, o e-mail de início e os lembretes dizem para qual plano você vai passar e a partir de que data, para você não achar que a mudança se perdeu. Sem mudança agendada, os e-mails saem iguais aos de sempre.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4303
    {
        id: '2026-11-12-admin-billing-screens-visual-fixes',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Las pantallas de billing del admin se leen y se usan mejor',
            en: 'The admin billing screens are easier to read and use',
            pt: 'As telas de billing do admin ficam mais fáceis de ler e usar'
        },
        body: {
            es: 'La conciliación de pagos y sus eventos ahora muestran todo con etiquetas en español, sin valores internos a la vista. En el diálogo «Nuevo código» los botones Cancelar y Revisar quedan siempre visibles aunque la ventana sea baja, y el botón de dar de baja una suscripción ya no se sale de la tarjeta en el celular.',
            en: 'Payment reconciliation and its events now show everything with readable labels, with no internal values on screen. In the "New code" dialog the Cancel and Review buttons always stay visible even in a short window, and the button to cancel a subscription no longer spills out of its card on a phone.',
            pt: 'A conciliação de pagamentos e seus eventos agora mostram tudo com rótulos legíveis, sem valores internos na tela. No diálogo «Novo código» os botões Cancelar e Revisar ficam sempre visíveis mesmo com a janela baixa, e o botão de cancelar uma assinatura não sai mais do cartão no celular.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4318
    {
        id: '2026-11-12-only-the-owner-publishes-a-listing',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Sólo el dueño publica su ficha, y queda registrado quién lo hizo',
            en: 'Only the owner publishes a listing, and who did it is recorded',
            pt: 'Só o dono publica a sua página, e fica registrado quem o fez'
        },
        body: {
            es: 'Un administrador ya no puede publicar la ficha de otra persona: la publicación la hace el dueño. Cada cambio de estado de una ficha guarda quién lo hizo, y sólo la publicación del propio dueño cuenta como publicación manual.',
            en: "An administrator can no longer publish somebody else's listing: the owner does it. Every status change of a listing records who made it, and only the owner's own publication counts as a manual publication.",
            pt: 'Um administrador não pode mais publicar a página de outra pessoa: a publicação é feita pelo dono. Cada mudança de estado de uma página guarda quem a fez, e só a publicação do próprio dono conta como publicação manual.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4280
    {
        id: '2026-11-11-scheduled-changes-failures-visible',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Los cambios de plan programados que fallan ya no frenan al resto',
            en: 'Scheduled plan changes that fail no longer hold back the rest',
            pt: 'As mudanças de plano agendadas que falham não seguram mais as demais'
        },
        body: {
            es: 'Si un cambio de plan programado falla una y otra vez, ya no bloquea la cola de los demás: se registra cuántas veces falló y el último error, y cada corrida informa cuántos quedaron agotados.',
            en: 'If a scheduled plan change keeps failing, it no longer blocks the queue for the others: how many times it failed and the last error are recorded, and each run reports how many were exhausted.',
            pt: 'Se uma mudança de plano agendada falha repetidamente, ela não bloqueia mais a fila das demais: fica registrado quantas vezes falhou e o último erro, e cada execução informa quantas ficaram esgotadas.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4308, #4329
    {
        id: '2026-11-12-gallery-lightbox-captions',
        publishedAt: '2026-11-13T05:26:56Z',
        highlight: false,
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
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4306, #4327
    {
        id: '2026-11-12-ai-faq-draft',
        publishedAt: '2026-11-13T04:26:56Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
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
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4321
    {
        id: '2026-11-12-listing-chat-knows-deposit-languages-events',
        publishedAt: '2026-11-13T03:26:56Z',
        highlight: false,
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
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4322
    {
        id: '2026-11-12-amenities-editor-by-category',
        publishedAt: '2026-11-13T02:26:56Z',
        highlight: false,
        roles: ['HOST'],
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
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4312
    {
        id: '2026-11-12-policies-deposit-languages-event-details',
        publishedAt: '2026-11-13T01:26:56Z',
        highlight: false,
        roles: ['HOST'],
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
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4312
    {
        id: '2026-11-12-capacity-max-nights-and-clearable-fields',
        publishedAt: '2026-11-13T00:26:56Z',
        highlight: false,
        roles: ['HOST'],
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
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4311
    {
        id: '2026-11-12-reorder-photos-by-dragging',
        publishedAt: '2026-11-12T23:26:56Z',
        highlight: false,
        roles: ['HOST'],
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
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4309
    {
        id: '2026-11-12-account-menu-collapsible-groups',
        publishedAt: '2026-11-12T22:26:56Z',
        highlight: false,
        title: {
            es: 'El menú de tu cuenta se pliega por secciones',
            en: 'Your account menu folds by section',
            pt: 'O menu da sua conta se recolhe por seções'
        },
        body: {
            es: 'En **Mi cuenta** cada grupo del menú se abre y se cierra, y la próxima vez lo encontrás como lo dejaste. El área de turista quedó al final y empieza cerrada, así tenés a mano lo que más usás.',
            en: 'In **My account** each menu group opens and closes, and next time you find it the way you left it. The traveller area moved to the bottom and starts closed, so what you use most stays at hand.',
            pt: 'Em **Minha conta** cada grupo do menu abre e fecha, e na próxima vez você o encontra como deixou. A área de turista ficou no final e começa fechada, para deixar à mão o que você mais usa.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #4279, #4283
    {
        id: '2026-11-11-external-reputation-on-listings',
        publishedAt: '2026-11-12T03:47:08Z',
        highlight: false,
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
        title: {
            es: 'Nuevos planes para publicar alojamientos, locales de Comer y salir y experiencias',
            en: 'New plans to list accommodations, Food & nightlife venues and experiences',
            pt: 'Novos planos para publicar hospedagens, locais de Comer e sair e experiências'
        },
        body: {
            es: 'Ahora podés publicar tu restaurante o tu experiencia, además de tu alojamiento, cada uno con sus propios planes. Empezás con 30 días de prueba gratis, sin cargar tarjeta, y recién después elegís si pagar. Todos los planes para publicar incluyen los beneficios de Turista VIP.',
            en: 'You can now list your restaurant or your experience, as well as your accommodation, each with its own plans. You start with a 30-day free trial, with no card required, and only then choose whether to pay. Every publishing plan includes the Tourist VIP benefits.',
            pt: 'Agora você pode publicar seu restaurante ou sua experiência, além da sua hospedagem, cada um com seus próprios planos. Você começa com 30 dias de teste grátis, sem cadastrar cartão, e só depois escolhe se quer pagar. Todos os planos para publicar incluem os benefícios do Turista VIP.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3743
    {
        id: '2026-10-21-passwords-accept-any-symbol',
        publishedAt: '2026-10-29T23:31:48Z',
        highlight: false,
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
