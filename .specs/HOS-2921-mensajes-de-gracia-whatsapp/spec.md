---
title: "WhatsApp assistant: grace messages after the quota limit, fixed text, no AI"
linear: HOS-2921
statusSource: linear
created: 2026-12-07
type: feature
smoke:
  - staging
smokeLabels:
  - status-needs-smoke-staging
areas:
  - api
  - db
  - billing
supersedes:
  - "HOS-2783 G-6 (parte del corte: «un solo corte y después silencio»)"
---

# Mensajes de gracia después del límite de WhatsApp

## 1. Resumen

Hoy, cuando una persona agota su cupo de WhatsApp, recibe **un** aviso de corte
y después el asistente queda en silencio total hasta que aparezca saldo nuevo.
En el smoke de HOS-2783 (pasos 54 a 56) el usuario escribió «¿cómo que llegué
al límite?? hola??» y «HOLA» y no recibió nada: el asistente «queda como
muerto».

Esta spec cambia esa regla. Después del límite, el asistente responde una
cantidad **acotada** de mensajes más con un **texto fijo**, sin pasar por el
modelo, que dice que se llegó al límite y da el link a los planes de la vertical
y al panel. Recién cuando se agotan esos mensajes de gracia vuelve el silencio.
Con un límite de 50, se responde hasta el mensaje 55 (decisión del owner,
2026-12-07; la cantidad exacta es la P-1).

Los mensajes de gracia no consumen cupo, no crean filas `ai_usage` ni
`whatsapp_quota_consumption`, y no llaman a ningún proveedor de IA.

## 2. Problema

- La regla vigente sale de HOS-2783, objetivo **G-6** («el aviso del 80% y el de
  corte salen una vez por período») y §8 («al pasarse: un solo mensaje de corte
  con link a los planes; después, silencio»). El gate la implementa en
  `apps/api/src/whatsapp/gate/whatsapp-assistant-gate.ts:293-307`: si el corte
  ya salió para la `quota_key` del período, devuelve
  `{ decision: 'silent', reason: 'limit_repeat' }` y el handler no manda nada
  (`apps/api/src/whatsapp/agent/conversation-handler.ts:238-245`).
- El silencio es indistinguible de una caída. El usuario no sabe si el bot se
  rompió, si no le llegó el mensaje o si tiene que hacer algo.
- El corte es un solo mensaje. Si la persona no lo lee (llegó junto con otras
  notificaciones, o lo leyó sin entenderlo), no hay segunda oportunidad.
- El mismo patrón «un aviso y después silencio» existe en otros dos lugares:
  - el aviso de «no está en tu plan», uno cada 24 h (`NOT_IN_PLAN_NOTICE_WINDOW_MS`,
    `whatsapp-assistant-gate.ts:76`, con `notInPlanWindow.claim`);
  - el aviso a un número sin vincular, uno cada 24 h
    (`UNLINKED_NOTICE_WINDOW_MS`, `apps/api/src/whatsapp/linking/linking-port.ts:38`).
    Ese es exactamente HOS-2906 (In Progress en Linear).

## 3. Objetivos

- G-1: Después del corte, el asistente responde hasta `N` mensajes más con un
  texto fijo (sin modelo). `N` es una constante de código (§6.2, P-1).
- G-2: Cada mensaje de gracia trae el link a los planes de la vertical que
  corresponde y el link al panel de asistentes (`/es/mi-cuenta/asistentes-ia/`).
- G-3: El último mensaje de gracia avisa que el asistente no va a responder más
  hasta que haya saldo nuevo (P-2). Después, silencio.
- G-4: Los mensajes de gracia no consumen cupo ni registran uso de IA.
- G-5: La cuenta de mensajes de gracia es **por conjunto de cupos** (la misma
  `quota_key` de HOS-2783 §6.7): un mes nuevo, otra prueba o un plan pago la
  reinician, igual que hoy reinician el corte.
- G-6: Un mensaje entrante recibe a lo sumo un mensaje de gracia, aunque se
  procese dos veces (recuperación).
- G-7: El mecanismo es reusable: la misma primitiva sirve para el aviso de «no
  está en tu plan» y para el de número sin vincular (HOS-2906), según P-4.

### 3.1 Qué reemplaza de HOS-2783

Esta spec **reemplaza explícitamente** la mitad «corte» de HOS-2783 G-6 y la
frase «después, silencio» de su §8 y de su plan de smoke (paso 5). Queda así:

| Regla | HOS-2783 (vigente) | HOS-2921 (nueva) |
|---|---|---|
| Aviso del 80% | Una vez por período | **Sin cambios** |
| Corte | Una vez por período, después silencio | El corte es el **primer** mensaje después del límite; le siguen hasta `N − 1` mensajes de gracia; después silencio |
| Deduplicación | `quota_key` + `[period.from, period.to)` | La misma, contando corte + gracia |
| Uso de IA | El corte no crea `ai_usage` (AC-24) | Tampoco la gracia |

Los criterios AC-12 y AC-23 de HOS-2783 siguen valiendo para el **corte**: no
sale un segundo corte en el mismo conjunto de cupos. Lo que cambia es que los
mensajes siguientes reciben gracia en vez de silencio. El test
`apps/api/test/whatsapp/gate/whatsapp-assistant-gate.test.ts` que hoy afirma
`silent / limit_repeat` para el mensaje 52 se actualiza en esta spec.

## 4. Fuera de alcance

- NG-1: Cambiar el aviso del 80%. Sigue saliendo una vez por período.
- NG-2: Responder con IA después del límite, aunque sea un modelo barato. La
  gracia es texto fijo por diseño: no cuesta tokens y no puede inventar.
- NG-3: Traducir los textos del bot a en/pt. Todo el copy del bot vive en
  español en `apps/api/src/whatsapp/copy.ts` (precedente de HOS-2185 §8) y los
  links van a `/es/`. Ni el usuario ni el actor guardan locale (U-5 de
  HOS-2335, `PORTAL_DEFAULT_LOCALE`). Si algún día se traduce el bot, va en un
  issue aparte para todo `copy.ts`.
- NG-4: Un mensaje de gracia distinto para cada mensaje del usuario (por
  ejemplo, contestar «hola» con «hola»). El texto no depende del contenido.
- NG-5: Templates de Meta. Todo sale dentro de la ventana de atención de 24 h.

## 5. Estado actual (verificado contra `origin/staging` `a9f09ff80f`, 2026-12-07)

- **Gate** (`whatsapp-assistant-gate.ts`):
  - `remaining < 1` → `expiredTrialCutOff` (AC-13 de HOS-2783) o corte normal.
  - `wasSent({ kind: 'quota_cut_off', range: period })` cuenta en
    `whatsapp_outbound_message` las filas con ese `kind`, `quota_key` y rango
    (`countByKindInRange`, `:196-210`). Las filas `failed` no cuentan, así que un
    corte que no salió se reintenta.
  - `cutOffText` (`:331-343`): con un cupo de prueba, texto de prueba + link a
    los planes de la vertical de la prueba que vence antes; sin prueba, el texto
    mensual con el panel y el MCP, **sin** link a planes.
  - `plansUrl` arma la URL con `buildPortalUrl({ destination: { kind: 'plans', vertical } })`
    (`:185-190`), que resuelve a `/es/planes/anfitriones/`,
    `/es/planes/comer-y-salir/` o `/es/planes/experiencias/`
    (`packages/portal-routes/src/portal-routes.ts`, `plansAccommodation`,
    `plansVenue`, `plansExperience`).
  - `panelUrl` = `HOSPEDA_SITE_URL` + `PANEL_PATH` (`/es/mi-cuenta/asistentes-ia/`,
    `linking-port.ts:41`).
- **Handler** (`conversation-handler.ts:238-258`): `silent` no manda nada;
  `deny_limit` manda `gate.notice` con `sendBestEffort`.
- **Recuperación**: `ANSWER_KINDS` (`apps/api/src/whatsapp/agent/conversation-deps.ts:43-49`)
  dice qué `kind` de salida cuentan como «este entrante ya tuvo respuesta».
  Incluye `quota_cut_off`; una pasada de recuperación no vuelve a procesar un
  entrante que ya tiene una de esas filas entregada.
- **Ledger de salida** (`packages/db/src/schemas/whatsapp/whatsapp-outbound-message.dbschema.ts`):
  `kind` está cerrado por `WHATSAPP_OUTBOUND_KINDS` y por un `CHECK` en la base;
  `category` es siempre `service`; `quota_key` existe desde la migración `0274`.
- **Textos**: `buildQuotaCutOffNotice` y `buildTrialQuotaCutOffNotice`
  (`apps/api/src/whatsapp/copy.ts:203-221`).
- **Ventana de 24 h**: el handler no responde un entrante más viejo que
  `WHATSAPP_WINDOW_MS` (`conversation-handler.ts:227-235`), y el sender tampoco.

## 6. Diseño propuesto

### 6.1 Decisiones del owner registradas

| Fecha | Decisión |
|---|---|
| 2026-12-07 | No cortar en seco. Dar unos mensajes de gracia; por ejemplo, con límite 50, responder hasta el 55. |
| 2026-12-07 | Los mensajes de gracia son automáticos y fijos, sin IA. Dicen que se alcanzó el límite e invitan a contratar más, con el link a los planes de la vertical y al panel. |

### 6.2 Cuántos mensajes de gracia: constante de código

**Propuesta: `WHATSAPP_QUOTA_GRACE_REPLIES = 5`** en
`apps/api/src/whatsapp/gate/whatsapp-assistant-gate.ts`, al lado de
`QUOTA_WARNING_PERCENT` y `NOT_IN_PLAN_NOTICE_WINDOW_MS`. Cuenta **todas** las
respuestas después del límite, corte incluido. Con límite 50:

| Mensaje del usuario | Respuesta |
|---|---|
| 1 a 50 | Agente (cuenta cupo) |
| 51 | Corte (texto de hoy, mejorado en §6.5) |
| 52 a 54 | Gracia (texto fijo corto) |
| 55 | Gracia final (texto fijo + «no te voy a responder más hasta…») |
| 56 en adelante | Silencio |

**¿Choca con el guard G7?** No. Se verificó `scripts/check-commercial-values-in-code.ts`:

- Mecánicamente, G7 sólo recorre `packages/payments/src` y
  `packages/service-core/src/services/billing`, y sólo marca literales numéricos
  cuyo nombre matchea `price|precio|amount|monto|tariff|fee|monthly|…`. Una
  constante en `apps/api/src/whatsapp/gate/` con ese nombre no lo dispara.
- Conceptualmente, G7 protege **valores comerciales**: lo que un plan vende y
  diferencia de otro. El límite de 50 lo es (HOS-2783 §6.1: «es dato del
  catálogo, nunca código»). La gracia **no** se vende ni varía por plan: es una
  regla de UX del canal, igual que el 80% del aviso o la ventana de 24 h del
  aviso «no está en tu plan», que ya son constantes de código.

Alternativas (P-1): una clave de catálogo nueva (`whatsapp_grace_replies`, con
G3/G18, filas por versión de plan y data-migration) o una env var. Las dos
agregan costo sin beneficio mientras el número no varíe por plan.

### 6.3 Cómo se cuenta: el ledger de salida, por conjunto de cupos

- `kind` nuevo en `WHATSAPP_OUTBOUND_KINDS`: **`quota_grace`**. Va con
  `quota_key` = la misma `period.key` del corte. Requiere migración (el `CHECK`
  de `kind`), carril estructural: `pnpm db:generate` + `pnpm db:migrate`
  (número al implementar; hoy el último es `0274`).
- Respuestas ya dadas después del límite =
  `countByKindInRange(quota_cut_off) + countByKindInRange(quota_grace)` con la
  misma `quota_key` y `[period.from, period.to)`. Las filas `failed` no cuentan
  (como hoy): una gracia que no salió no gasta un lugar.
- Para no sumar dos consultas, `WhatsappOutboundMessageModel` gana
  `countByKindsInRange({ userId, kinds, from, to, quotaKey })` (un solo
  `count(*)` con `kind IN (…)`). El índice
  `whatsapp_outbound_message_user_kind_created_idx` ya cubre la consulta.
- El corte de una prueba vencida antes del cron (`expiredTrialCutOff`, clave
  `expired:trial:<vertical>@<startedAt>`) usa la misma regla con su propia
  clave.

**Por qué no un contador nuevo (Redis o una tabla):** el ledger ya es la fuente
de «qué le mandamos a quién y cuándo», ya está deduplicado por conjunto de
cupos, sobrevive a reinicios y ya lo purga la retención de 30 días
(`whatsapp-message-retention.job.ts`). Un contador aparte podría desincronizarse
del ledger.

### 6.4 Decisión del gate

`WhatsAppGateResult` gana una variante:

```ts
| {
      readonly decision: 'deny_limit_grace';
      readonly notice: WhatsAppGateNotice; // kind: 'quota_grace', quotaKey
      readonly isLast: boolean;
  }
```

Con `remaining < 1`:

1. `sentAfterLimit = countByKindsInRange([quota_cut_off, quota_grace])`.
2. `sentAfterLimit === 0` → `deny_limit` (el corte), como hoy.
3. `0 < sentAfterLimit < WHATSAPP_QUOTA_GRACE_REPLIES` → `deny_limit_grace`;
   `isLast = sentAfterLimit === WHATSAPP_QUOTA_GRACE_REPLIES − 1`.
4. Si no → `silent` / `limit_repeat` (como hoy).

El handler trata `deny_limit_grace` igual que `deny_limit`: `sendBestEffort` del
`notice` y `return`. **Nunca** corre el agente, nunca llama a `recordInteraction`
ni a la atribución.

### 6.5 Textos (`copy.ts`)

El link a los planes depende del cupo agotado (P-3):

- Con un cupo de prueba (o una prueba vencida antes del cron): los planes de la
  vertical de esa prueba (hoy ya es así para el corte).
- Sólo mensual: hoy el corte no trae link a planes. **Propuesta:** el link a
  «Mis complementos» (`/es/mi-cuenta/complementos/`, destino `addons`), porque
  quien ya paga un plan compra más interacciones con un add-on; más el link a los
  planes de la vertical de la primera fuente del cupo mensual
  (`terms[].sources[0].vertical`, HOS-2783 §6.8), para subir de plan.

Textos propuestos (voseo, cortos; el copy final lo ajusta el owner en la
revisión del PR):

- **Corte en prueba** (sin cambios): el de hoy.
- **Corte mensual** (cambia): «Llegaste al límite de consultas de WhatsApp de
  este mes. Para seguir usándome, podés sumar más consultas acá: {addonsUrl}, o
  pasarte a un plan con más: {plansUrl}. Mientras tanto podés gestionar todo
  desde tu panel ({panelUrl}).»
- **Gracia** (`buildQuotaGraceNotice`): «Ya llegaste al límite de consultas de
  WhatsApp, así que no puedo responderte esto. Para seguir usándome, mirá los
  planes: {plansUrl}. Tu panel: {panelUrl}.» (en mensual, con `addonsUrl` en
  lugar de `plansUrl` según P-3).
- **Gracia final** (`buildQuotaGraceFinalNotice`): el de gracia + «Este es mi
  último aviso automático: no voy a contestar más mensajes por acá hasta que
  tengas consultas disponibles {cuándo}.» con `{cuándo}`:
  - prueba: «(cuando contrates un plan que me incluya)»;
  - mensual: «(el mes que viene, o antes si sumás más)».

Los mensajes de gracia no incluyen el contenido del mensaje del usuario ni
números de cupo (no hay nada nuevo que decir; el panel tiene el desglose).

### 6.6 Idempotencia y concurrencia

- **Un entrante, una gracia.** Se agrega `quota_grace` a `ANSWER_KINDS`
  (`conversation-deps.ts:43`): una recuperación no vuelve a procesar un entrante
  cuya gracia ya se entregó. Además, la fila de salida lleva `inbound_id`.
- **Dos entrantes simultáneos** del mismo usuario pueden leer el mismo
  `sentAfterLimit` y mandar los dos. Hoy el gate acepta ese riesgo para el corte
  y el 80% (`whatsapp-assistant-gate.ts:34-35`). Para la gracia, el sobrante
  queda acotado por la concurrencia real de un humano escribiendo (en la
  práctica, 1 de más). **Propuesta: aceptar el sobrante, documentado en el
  header**, sin lock. Alternativa robusta (si el owner la prefiere): un
  `pg_advisory_xact_lock(hashtextextended('wa:grace:' || userId, 0))` alrededor
  de contar + insertar la fila `queued` (precedente:
  `apps/api/src/utils/trial/trial-machine-ports.ts:231`). La fila `queued` ya se
  inserta antes de llamar a Meta (`outbound-sender.ts`), así que el lock no
  espera la red. No se pregunta como decisión: si la revisión lo pide, se usa el
  lock.

### 6.7 Costo de Meta: categoría de cada mensaje

- Toda respuesta del asistente es **texto libre dentro de la ventana de atención
  de 24 h** (cada mensaje del usuario la reabre). La columna `category` ya
  guarda `service` para todas.
- Con el modelo de precios por mensaje de Meta (vigente desde el 1/7/2025), los
  mensajes de servicio (texto libre dentro de la ventana) **no se cobran**. Sólo
  se cobran los templates (marketing, utility fuera de la ventana,
  autenticación). Ningún mensaje de gracia es un template.
- Costo marginal de la gracia: 0 en Meta, 0 en IA. El único costo es una fila
  más en el ledger por mensaje (purgada a los 30 días).
- **A verificar al implementar** contra la página de precios de Meta para
  Argentina, porque Meta cambia esas reglas: que los mensajes de servicio sigan
  siendo gratis. Si dejaran de serlo, `N` acota el costo igual.

### 6.8 Relación con HOS-2906 (número sin vincular) y con «no está en tu plan»

Los tres casos son el mismo patrón: un aviso fijo, una ventana, y silencio
después. La primitiva de esta spec es «hasta `N` respuestas fijas por clave y
ventana, la última avisa que se termina». Se puede aplicar a:

| Caso | Hoy | Clave | Dónde se cuenta |
|---|---|---|---|
| Límite (esta spec) | 1 corte por `quota_key` | `quota_key` | ledger de salida |
| No está en tu plan | 1 por 24 h por usuario | `userId` | `notInPlanWindow` (Redis, `reply-window.ts`) |
| Sin vincular (HOS-2906) | 1 por 24 h por número | teléfono | `noticeWindow` (Redis) |

El aviso «no está en tu plan» y el de número sin vincular se cuentan en Redis
con `createReplyWindow` (un `claim` atómico por ventana). Para ellos, la
primitiva es un `claim` con tope: `createReplyWindow` gana `maxReplies` (hoy
implícito 1) y devuelve `{ ordinal }` en lugar de `{ first }`. El número sin
vincular no tiene `userId`, así que el ledger no sirve; Redis sí.

Cómo se reparte el trabajo es la P-4.

## 7. Modelo de datos y contratos

- `WHATSAPP_OUTBOUND_KINDS` + `'quota_grace'`; migración del `CHECK`.
- `WhatsappOutboundMessageModel.countByKindsInRange`.
- `WhatsAppGateResult` + `deny_limit_grace`.
- `WhatsAppGateDeps` + `addonsUrl()` (destino `addons` de `@repo/portal-routes`).
- `copy.ts`: `buildQuotaGraceNotice`, `buildQuotaGraceFinalNotice`, nuevo texto
  de `buildQuotaCutOffNotice` (recibe `addonsUrl` y `plansUrl`).
- Sin cambios en `ai_usage`, `whatsapp_quota_consumption`, `catalog_key` ni en
  el contrato del panel (`WhatsAppUsageSchema`).

## 8. Historias de usuario

- H-1: Como dueño que llegó al límite, quiero que el asistente me siga
  contestando algo, para saber que no se rompió.
- H-2: Como dueño que llegó al límite, quiero el link para contratar más, para
  seguir usándolo sin buscar dónde.
- H-3: Como dueño que insiste, quiero que el asistente me avise cuándo deja de
  contestar, para no escribirle a la nada.
- H-4: Como owner de Hospeda, quiero que la gracia no cueste IA ni cupo, para
  que el límite siga siendo un límite.

## 9. Criterios de aceptación

Reloj fijo, `now` inyectado, fakes del ledger. Límite de prueba 50.

- AC-1: Dado un usuario con 50/50 en su prueba y ningún aviso enviado, cuando
  escribe, entonces el gate devuelve `deny_limit` con el texto de corte en
  prueba y `quota_key` = `period.key`.
- AC-2: Dado el corte ya enviado (1 fila `quota_cut_off` `sent`), cuando escribe
  el mensaje 52, entonces devuelve `deny_limit_grace` con `isLast: false`, `kind`
  `quota_grace`, el link a `/es/planes/<vertical-de-la-prueba>/` y a
  `/es/mi-cuenta/asistentes-ia/`.
- AC-3: Dado corte + 3 gracias enviadas, cuando escribe el mensaje 55, entonces
  devuelve `deny_limit_grace` con `isLast: true` y el texto final.
- AC-4: Dado corte + 4 gracias enviadas, cuando escribe el mensaje 56, entonces
  devuelve `silent` / `limit_repeat` y no se manda nada.
- AC-5: Dada una gracia con estado `failed`, cuando escribe de nuevo, entonces
  esa gracia no cuenta y sale otra en su lugar.
- AC-6: Dado cualquier `deny_limit_grace`, cuando el handler lo procesa,
  entonces no corre el agente, no hay fila nueva en `ai_usage` ni en
  `whatsapp_quota_consumption`, y hay exactamente una fila `quota_grace` con
  `inbound_id` del mensaje.
- AC-7: Dado un entrante cuya gracia ya se entregó, cuando la recuperación lo
  vuelve a tomar, entonces no se manda una segunda gracia.
- AC-8: Dado el silencio del AC-4 y una prueba extendida (misma `quota_key`),
  cuando escribe, entonces sigue en silencio (no hay gracia nueva).
- AC-9: Dado el silencio del AC-4, cuando paga un Premium (cambia la
  `quota_key`) y después agota ese cupo, entonces vuelven a salir un corte y
  hasta 4 gracias.
- AC-10: Dado un cupo sólo mensual agotado, cuando sale el corte o una gracia,
  entonces el texto trae el link a `/es/mi-cuenta/complementos/` (o lo que decida
  P-3) y al panel, y nunca menciona «la prueba».
- AC-11: Dada una prueba vencida antes del cron (AC-13 de HOS-2783), cuando
  escribe después del corte, entonces recibe gracias con la clave
  `expired:trial:<vertical>@<startedAt>` y el link a los planes de esa vertical.
- AC-12: Dado el aviso del 80%, cuando se cruza el umbral, entonces sale una vez
  por período, igual que hoy (sin regresión de HOS-2783 AC-22).
- AC-13: Dado `WHATSAPP_OUTBOUND_KINDS`, cuando corre `pnpm db:migrate` sobre una
  base vacía, entonces el `CHECK` acepta `quota_grace`.

## 10. Riesgos

- R-1: **Insistencia que parece spam.** Cinco respuestas automáticas a alguien
  frustrado pueden irritar. Mitigación: textos distintos (corte, gracia, final)
  y la final dice claramente que se termina.
- R-2: **Bloqueo o reporte del número por el usuario.** Un usuario que reporta el
  número afecta la calidad del número en Meta. La gracia es respuesta a mensajes
  del usuario (no iniciados por nosotros), con tope bajo. Riesgo bajo.
- R-3: **Sobrante concurrente** (§6.6). Acotado y aceptado, o lock.
- R-4: **Tests de HOS-2783 que afirman silencio.** Hay que actualizarlos, no
  borrarlos: la aserción pasa de «silent en el 52» a «silent en el 56».
- R-5: **Cambios de Meta en la tarifa de servicio** (§6.7). `N` acota el peor
  caso.

## 11. Plan de smoke (staging)

1. Usuario de prueba con allowlist, prueba de 50 (o bajar el override a 3 en
   staging para no mandar 50 mensajes; dato de catálogo, no código).
2. Agotar el cupo: sale el corte con link a planes de la vertical y al panel.
3. Mandar 4 mensajes más: salen 3 gracias y una final, con links que abren.
4. Mandar un mensaje más: silencio. En la base: 1 `quota_cut_off` + 4
   `quota_grace` con la misma `quota_key`; 0 filas `ai_usage` nuevas desde el
   corte.
5. Repetir con un usuario con plan pago agotado: textos mensuales con el link de
   complementos.

## 12. Notas de implementación

- Fase 1: migración del `kind` + `countByKindsInRange` + tests del modelo.
- Fase 2: gate (`deny_limit_grace`), handler, `ANSWER_KINDS`, copy. Tests en
  `apps/api/test/whatsapp/gate/whatsapp-assistant-gate.test.ts` y
  `apps/api/test/whatsapp/agent/conversation-handler*.test.ts`.
- Fase 3 (según P-4): `createReplyWindow` con `maxReplies` y su uso en «no está
  en tu plan» y en el número sin vincular.
- Mutaciones mínimas a verificar: cambiar `<` por `<=` en el tope; quitar
  `quota_grace` de `ANSWER_KINDS`; contar sólo `quota_cut_off`.

## 13. Decisiones pendientes del owner

- **P-1 · Cantidad de gracia.** ¿Cuántas respuestas después del límite y dónde
  vive el número?
  - A (**recomendada**): 5 en total, corte incluido (51 a 55), constante de
    código. No es valor comercial (§6.2), no varía por plan, y cambiarlo es un
    PR de una línea.
  - B: 5 de gracia **además** del corte (51 corte, 52 a 56 gracia).
  - C: clave del catálogo por plan. Sólo vale si algún día la gracia se vende o
    cambia por plan; hoy agrega migración, G3/G18 y data-migration por nada.
- **P-2 · Después de la gracia.** ¿Qué pasa con el mensaje 56 en adelante?
  - A (**recomendada**): la última gracia avisa que no habrá más respuestas y
    después silencio.
  - B: silencio sin aviso final (la última gracia es igual a las otras).
  - C: un recordatorio cada 24 h mientras siga escribiendo (otra ventana más
    para mantener).
- **P-3 · Link en el corte y la gracia mensuales.** Hoy el corte mensual no trae
  link a planes.
  - A (**recomendada**): link a «Mis complementos» (comprar más interacciones) y
    a los planes de la vertical de la primera fuente del cupo mensual, más el
    panel.
  - B: sólo los planes de la vertical, como en la prueba.
  - C: sólo el panel, como hoy.
- **P-4 · Alcance: «no está en tu plan» y HOS-2906.**
  - A (**recomendada**): esta spec construye la primitiva y la aplica también a
    «no está en tu plan» y al número sin vincular; HOS-2906 queda absorbida (se
    cierra con el PR que complete esta spec). Un mecanismo, una revisión. El
    COORD del smoke ya lo anticipaba.
  - B: esta spec sólo hace el límite; HOS-2906 sigue por su lado reusando la
    primitiva cuando esté.
  - C: las tres por separado, cada una con su contador.

## 14. Linear

Seguimiento canónico: HOS-2921. Relacionados: HOS-2783 (reemplaza la parte
«corte y silencio» de G-6), HOS-2906 (número sin vincular, P-4), HOS-2185
(asistente de WhatsApp). Evidencia: `.smoke/hos-2783-trial-wa.RESUME.md`,
pasos 54 a 56.
