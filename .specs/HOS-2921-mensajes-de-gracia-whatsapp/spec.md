---
title: "WhatsApp assistant: fixed replies after the quota limit, not-in-plan and unlinked numbers, with a 10-minute rate brake"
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
absorbs:
  - HOS-2906
---

# Respuestas fijas después del límite, sin plan o sin vínculo

## 1. Resumen

Hoy, en tres situaciones, el asistente de WhatsApp manda **un** aviso y después
queda en silencio:

- cuando la persona agota su cupo (un corte por conjunto de cupos);
- cuando su plan no incluye el asistente (un aviso cada 24 h);
- cuando el número no está vinculado (un aviso cada 24 h, HOS-2906).

En el smoke de HOS-2783 (pasos 54 a 56) el usuario escribió «¿cómo que llegué al
límite?? hola??» y «HOLA» y no recibió nada: el asistente «queda como muerto».

Esta spec cambia la regla en los tres casos. Cada mensaje del usuario recibe una
**respuesta fija** (sin modelo) que explica la situación y da el link que la
resuelve. **No hay tope total** de respuestas. El único límite es un **freno de
ritmo: como mucho una respuesta fija cada 10 minutos por número**, para que dos
bots no queden contestándose en un loop.

Las respuestas fijas no consumen cupo, no crean filas `ai_usage` ni
`whatsapp_quota_consumption`, y no llaman a ningún proveedor de IA. HOS-2906
queda absorbida por esta spec.

## 2. Problema

- La regla vigente del cupo sale de HOS-2783, objetivo **G-6** («el aviso del 80%
  y el de corte salen una vez por período») y §8 («al pasarse: un solo mensaje de
  corte con link a los planes; después, silencio»). El gate la implementa en
  `apps/api/src/whatsapp/gate/whatsapp-assistant-gate.ts` (rama `remaining < 1`):
  si el corte ya salió para la `quota_key` del período, devuelve
  `{ decision: 'silent', reason: 'limit_repeat' }` y el handler
  (`apps/api/src/whatsapp/agent/conversation-handler.ts`, rama
  `gate.decision === 'silent'`) no manda nada.
- «No está en tu plan»: un aviso por usuario cada 24 h
  (`NOT_IN_PLAN_NOTICE_WINDOW_MS` y `notInPlanWindow`, en el mismo gate).
- Número sin vincular: un aviso por número cada 24 h
  (`UNLINKED_NOTICE_WINDOW_MS`, `apps/api/src/whatsapp/linking/linking-port.ts`).
  Es HOS-2906.
- En los tres casos, el silencio es indistinguible de una caída: el usuario no
  sabe si el bot se rompió, si no le llegó el mensaje o qué tiene que hacer.

## 3. Objetivos

- G-1: Cupo agotado, sin plan o sin vínculo: **cada** mensaje del usuario recibe
  una respuesta fija, salvo que el freno de ritmo la frene.
- G-2: Freno de ritmo: **una respuesta fija cada 10 minutos por número**,
  compartido por los tres casos. Sin tope total.
- G-3: Cada respuesta fija trae el link que resuelve la situación:
  - cupo de prueba agotado: planes de la vertical de la prueba + panel;
  - cupo mensual agotado: «Mis complementos» + planes de la vertical + panel;
  - sin plan: planes de la vertical;
  - sin vínculo: panel para vincular (el texto de hoy).
- G-4: Las respuestas fijas no consumen cupo ni registran uso de IA.
- G-5: Un mensaje entrante recibe a lo sumo una respuesta fija, aunque se
  procese dos veces (recuperación).
- G-6: El corte (primer mensaje después del límite) sigue saliendo una vez por
  conjunto de cupos, como hoy.

### 3.1 Qué reemplaza de HOS-2783

Esta spec **reemplaza explícitamente** la mitad «corte» de HOS-2783 G-6 y la
frase «después, silencio» de su §8 y de su plan de smoke (paso 5):

| Regla | HOS-2783 (vigente) | HOS-2921 (nueva) |
|---|---|---|
| Aviso del 80% | Una vez por período | **Sin cambios** |
| Corte | Una vez por período, después silencio | Una vez por período; después, una respuesta fija por mensaje, con el freno de 10 min |
| Deduplicación del corte | `quota_key` + `[period.from, period.to)` | **La misma** |
| Uso de IA | Un aviso o corte no crea `ai_usage` (AC-24) | Tampoco la respuesta fija |

El criterio **AC-12** de HOS-2783 (con 50 ya usadas, «no sale un segundo
corte») sigue valiendo para el **corte**. Lo que cambia es que el mensaje
siguiente recibe una respuesta fija en lugar de silencio. El test de
`apps/api/test/whatsapp/gate/whatsapp-assistant-gate.test.ts` que hoy afirma
`silent / limit_repeat` después del corte se actualiza en esta spec.

## 4. Fuera de alcance

- NG-1: Cambiar el aviso del 80%. Sigue saliendo una vez por período.
- NG-2: Responder con IA después del límite, aunque sea un modelo barato.
- NG-3: Traducir los textos del bot a en/pt. Todo el copy del bot vive en
  español en `apps/api/src/whatsapp/copy.ts` (precedente de HOS-2185 §8) y los
  links van a `/es/` (`PORTAL_DEFAULT_LOCALE`: ni el usuario ni el actor guardan
  locale).
- NG-4: Respuestas que dependan del contenido del mensaje.
- NG-5: Templates de Meta. Todo sale dentro de la ventana de atención de 24 h.
- NG-6: La respuesta `non_text` a imágenes y audios (HOS-2923 la toca para los
  audios). Hoy no tiene freno; ver R-4.
- NG-7: El tope de intentos de código de vínculo (`linkTooManyAttempts`): sigue
  con su ventana propia.

## 5. Estado actual (verificado contra `origin/staging`, 2026-12-07)

- **Gate** (`whatsapp-assistant-gate.ts`):
  - `remaining < 1` → `expiredTrialCutOff` (AC-13 de HOS-2783) o corte normal.
  - `wasSent({ kind: 'quota_cut_off', range: period })` cuenta en
    `whatsapp_outbound_message` las filas con ese `kind`, `quota_key` y rango.
    Las filas `failed` no cuentan.
  - `cutOffText`: con un cupo de prueba, texto de prueba + link a los planes de
    la vertical de la prueba que vence antes; sin prueba, texto mensual con el
    panel y el MCP, **sin** link a planes.
  - `plansUrl` usa `buildPortalUrl({ destination: { kind: 'plans', vertical } })`:
    `/es/planes/anfitriones/`, `/es/planes/comer-y-salir/` o
    `/es/planes/experiencias/` (`packages/portal-routes/src/portal-routes.ts`).
  - `panelUrl` = `HOSPEDA_SITE_URL` + `PANEL_PATH` (`/es/mi-cuenta/asistentes-ia/`).
  - «No está en tu plan»: `notInPlanWindow.claim` antes de mandar y `release`
    si el envío falla.
- **Ventanas de respuesta** (`apps/api/src/whatsapp/linking/reply-window.ts`):
  `createReplyWindow({ prefix, windowMs })` con `claim({ subject, now })` →
  `{ first }` atómico en Redis, y `release({ subject })`. Es la primitiva que
  usan «no está en tu plan» y el aviso de número sin vincular.
- **Handler**: `silent` no manda nada; `deny_limit` y `deny_not_in_plan` mandan
  su `notice` con `sendBestEffort`.
- **Recuperación**: `ANSWER_KINDS` (`apps/api/src/whatsapp/agent/conversation-deps.ts`)
  lista los `kind` de salida que cuentan como «este entrante ya tuvo
  respuesta». Incluye `not_in_plan` y `quota_cut_off`.
- **Ledger de salida** (`packages/db/src/schemas/whatsapp/whatsapp-outbound-message.dbschema.ts`):
  `kind` cerrado por `WHATSAPP_OUTBOUND_KINDS` y por un `CHECK`; `category`
  siempre `service`; `quota_key` desde la migración `0274`.

## 6. Diseño propuesto

### 6.1 Decisiones del owner registradas

| Fecha | Decisión |
|---|---|
| 2026-12-07 | No cortar en seco: después del límite, respuestas automáticas y fijas, sin IA, que dicen que se alcanzó el límite e invitan a contratar más, con el link a los planes de la vertical y al panel. |
| 2026-12-07 (P-1) | **Sin tope total** de respuestas fijas. Freno de ritmo: **una respuesta fija cada 10 minutos por número**, contra loops con bots. La pregunta de qué pasa «después de la última» (ex P-2) queda sin efecto. |
| 2026-12-07 (P-3) | Cupo mensual agotado: links a **«Mis complementos»** y a los **planes de la vertical**. |
| 2026-12-07 (P-4) | El mismo mecanismo (respuesta fija sin tope, una cada 10 min) para **cupo agotado, «no está en tu plan» y número sin vincular**. **HOS-2906 queda absorbida** por HOS-2921. |
| 2026-12-07 (P-1) | Verificar contra la documentación de Meta que los mensajes de servicio dentro de las 24 h son gratis (§6.7). |

### 6.2 El freno de ritmo

- Constante `WHATSAPP_FIXED_REPLY_INTERVAL_MS = 10 * 60_000` en un módulo nuevo
  `apps/api/src/whatsapp/gate/fixed-reply-brake.ts`, que exporta
  `createFixedReplyBrake()` =
  `createReplyWindow({ prefix: 'wa:fixedreply', windowMs: WHATSAPP_FIXED_REPLY_INTERVAL_MS })`.
- **Clave: el número normalizado** (E.164, `normalizeWhatsAppPhone`), no el
  `userId`: el número sin vincular no tiene usuario, y el loop con un bot es por
  número.
- **Una sola ventana para los tres casos.** Un número recibe como mucho una
  respuesta fija cada 10 min, sea del caso que sea.
- Se **reclama antes de mandar** (atómico, como hoy «no está en tu plan») y se
  **devuelve** (`release`) si el envío falla, para que un envío fallido no
  silencie 10 minutos.
- **¿Choca con el guard G7?** No. `scripts/check-commercial-values-in-code.ts`
  sólo recorre `packages/payments/src` y
  `packages/service-core/src/services/billing`, y sólo marca literales con
  nombres de precio o monto. Además, el freno no se vende ni varía por plan: es
  una regla del canal, como el 80% del aviso.
- **Por qué Redis y no el ledger:** la ventana es por número (el ledger no tiene
  usuario para un número sin vincular), y `createReplyWindow` ya es la primitiva
  atómica que usan estos avisos. El ledger sigue registrando cada mensaje para
  auditoría.

### 6.3 Cupo agotado

Con `remaining < 1`:

1. Si el corte todavía no salió para la `quota_key` del período →
   `deny_limit` con el corte, **como hoy**. El corte **no** reclama el freno:
   así, la respuesta inmediata del usuario («¿cómo que llegué al límite?») recibe
   la primera respuesta fija sin esperar 10 minutos.
2. Si el corte ya salió → reclamar el freno con el número:
   - ganó → `deny_limit_reply`, una respuesta fija con `kind` nuevo
     **`quota_limit_reply`** y la misma `quota_key`;
   - perdió → `silent` / `rate_brake` (razón nueva).

El corte de una prueba vencida antes del cron (`expiredTrialCutOff`, clave
`expired:trial:<vertical>@<startedAt>`) sigue la misma regla.

`WhatsAppGateResult` gana:

```ts
| {
      readonly decision: 'deny_limit_reply';
      readonly notice: WhatsAppGateNotice; // kind: 'quota_limit_reply', quotaKey
      readonly release: () => Promise<void>;
  }
```

y `WhatsAppGateSilentReason` gana `'rate_brake'`. El gate necesita el número:
`EvaluateWhatsAppGateInput` suma `phone` (el handler ya lo tiene en el
entrante).

### 6.4 «No está en tu plan»

- Hoy: un aviso por usuario cada 24 h (`notInPlanWindow`).
- Nuevo: **cada** mensaje recibe el aviso (`buildNotInPlanNotice`, texto de hoy),
  frenado por la misma ventana de 10 min por número. `NOT_IN_PLAN_NOTICE_WINDOW_MS`
  y `notInPlanWindow` se borran.
- El link a los planes: hoy siempre alojamiento (`plansUrl()` sin vertical). Se
  mantiene; elegir la vertical sin plan queda para cuando haya una señal
  confiable (sin plan no hay vertical «del usuario»).

### 6.5 Número sin vincular (absorbe HOS-2906)

- Hoy: un `unlinked_notice` por número cada 24 h (`noticeWindow` en
  `linking-port.ts`).
- Nuevo: **cada** mensaje recibe el aviso (`buildUnlinkedNotice`, texto de hoy),
  con la ventana de 10 min por número. `UNLINKED_NOTICE_WINDOW_MS` se borra.
- El flujo de código de vínculo no cambia (un código válido se procesa siempre;
  el tope de intentos tiene su propia ventana).

### 6.6 Textos (`copy.ts`)

- **Corte en prueba**: sin cambios.
- **Corte mensual** (cambia, P-3): «Llegaste al límite de consultas de WhatsApp
  de este mes. Para seguir usándome, podés sumar más consultas en tus
  complementos ({addonsUrl}) o pasarte a un plan con más ({plansUrl}). Mientras
  tanto podés gestionar todo desde tu panel ({panelUrl}).»
- **Respuesta fija en prueba** (`buildTrialQuotaLimitReply`): «Ya llegaste al
  límite de consultas de WhatsApp de tu prueba, así que no puedo responderte
  esto. Para seguir usándome, mirá los planes: {plansUrl}. Tu panel:
  {panelUrl}.»
- **Respuesta fija mensual** (`buildQuotaLimitReply`): «Ya llegaste al límite de
  consultas de WhatsApp de este mes, así que no puedo responderte esto. Podés
  sumar más en tus complementos ({addonsUrl}) o ver los planes ({plansUrl}). Tu
  panel: {panelUrl}.»
- `addonsUrl` = destino `addons` de `@repo/portal-routes`
  (`/es/mi-cuenta/complementos/`). `plansUrl` del mensual = planes de la
  vertical de la primera fuente del cupo mensual (`terms[].sources[0].vertical`,
  HOS-2783 §6.8).
- «No está en tu plan» y número sin vincular: los textos de hoy.

El copy final lo ajusta el owner en la revisión del PR.

### 6.7 Costo de Meta: categoría de cada mensaje

- Toda respuesta fija es **texto libre dentro de la ventana de atención de 24 h**
  (cada mensaje del usuario la reabre). La columna `category` ya guarda
  `service`.
- Con el modelo de precios por mensaje de Meta (vigente desde el 1/7/2025), los
  mensajes de servicio no se cobran; sólo se cobran los templates. Ninguna
  respuesta fija es un template.
- **A verificar al implementar** contra la documentación de precios de Meta para
  Argentina (decisión del owner): que el servicio dentro de las 24 h siga siendo
  gratis. Sin tope total, el freno es lo que acota el volumen: como mucho 6
  respuestas por hora y 144 por día por número.

### 6.8 Idempotencia y concurrencia

- **Un entrante, una respuesta fija.** `quota_limit_reply` se suma a
  `ANSWER_KINDS`; `not_in_plan` ya está. La fila de salida lleva `inbound_id`.
  Para el número sin vincular, la recuperación del procesador ya no reprocesa
  una fila terminada.
- **Dos entrantes simultáneos** del mismo número: el `claim` es atómico (`SET NX`
  con expiración), así que sólo uno gana. No hace falta lock.

## 7. Modelo de datos y contratos

- `WHATSAPP_OUTBOUND_KINDS` + `'quota_limit_reply'`; migración del `CHECK`
  (carril estructural, `pnpm db:generate`, con el siguiente número libre).
- `WhatsAppGateResult` + `deny_limit_reply`; `WhatsAppGateSilentReason` +
  `'rate_brake'`; `EvaluateWhatsAppGateInput` + `phone`.
- `WhatsAppGateDeps`: `notInPlanWindow` se reemplaza por `fixedReplyBrake`; suma
  `addonsUrl()`.
- `LinkingPortDeps`: `noticeWindow` se reemplaza por el mismo `fixedReplyBrake`.
- `copy.ts`: `buildQuotaLimitReply`, `buildTrialQuotaLimitReply`, nuevo texto de
  `buildQuotaCutOffNotice` (recibe `addonsUrl` y `plansUrl`).
- Sin cambios en `ai_usage`, `whatsapp_quota_consumption`, `catalog_key` ni en
  el contrato del panel.

## 8. Historias de usuario

- H-1: Como dueño que llegó al límite, quiero que el asistente me siga
  contestando algo, para saber que no se rompió.
- H-2: Como dueño que llegó al límite, quiero el link para contratar más, para
  seguir usándolo sin buscar dónde.
- H-3: Como persona con un número sin vincular, quiero que cada vez que escribo
  me digan cómo vincularlo (HOS-2906).
- H-4: Como owner de Hospeda, quiero que esas respuestas no cuesten IA ni cupo y
  que un bot no pueda tenernos en un loop.

## 9. Criterios de aceptación

Reloj fijo, `now` inyectado, fakes del ledger y de la ventana. Límite de prueba
50.

- AC-1: Dado un usuario con 50/50 en su prueba y ningún aviso enviado, cuando
  escribe, entonces el gate devuelve `deny_limit` con el texto de corte en prueba
  y `quota_key` = `period.key`, y el freno **no** queda reclamado.
- AC-2: Dado el corte ya enviado, cuando escribe 30 s después, entonces devuelve
  `deny_limit_reply` con `kind` `quota_limit_reply`, el link a
  `/es/planes/<vertical-de-la-prueba>/` y a `/es/mi-cuenta/asistentes-ia/`.
- AC-3: Dada una respuesta fija enviada hace 3 min al mismo número, cuando
  escribe, entonces devuelve `silent` / `rate_brake` y no se manda nada.
- AC-4: Dada una respuesta fija enviada hace 10 min o más, cuando escribe,
  entonces sale otra respuesta fija. Con 30 mensajes espaciados 10 min, salen 30
  respuestas (no hay tope total).
- AC-5: Dada una respuesta fija cuyo envío falla, cuando termina el turno,
  entonces el freno se devuelve y el mensaje siguiente recibe respuesta.
- AC-6: Dado cualquier `deny_limit_reply`, cuando el handler lo procesa,
  entonces no corre el agente, no hay fila nueva en `ai_usage` ni en
  `whatsapp_quota_consumption`, y hay exactamente una fila `quota_limit_reply`
  con `inbound_id` del mensaje.
- AC-7: Dado un entrante cuya respuesta fija ya se entregó, cuando la
  recuperación lo vuelve a tomar, entonces no se manda otra.
- AC-8: Dado el cupo agotado y una prueba extendida (misma `quota_key`), cuando
  escribe, entonces no sale un segundo corte (HOS-2783 AC-12) y sí una respuesta
  fija, si el freno lo permite.
- AC-9: Dado un cupo sólo mensual agotado, cuando sale el corte o una respuesta
  fija, entonces el texto trae los links a `/es/mi-cuenta/complementos/`, a los
  planes de la vertical de la primera fuente y al panel, y nunca menciona «la
  prueba».
- AC-10: Dada una prueba vencida antes del cron (HOS-2783 AC-13), cuando escribe
  después del corte, entonces recibe respuestas fijas con el link a los planes de
  esa vertical.
- AC-11: Dado un usuario sin el asistente en su plan, cuando manda dos mensajes
  con 11 min de diferencia, entonces recibe el aviso dos veces (hoy: una cada
  24 h); con 2 min de diferencia, una sola.
- AC-12: Dado un número sin vincular, cuando manda dos mensajes con 11 min de
  diferencia, entonces recibe el aviso de vínculo dos veces; con 2 min, una sola
  (HOS-2906).
- AC-13: Dado un número que recibió un aviso de «sin vincular» hace 2 min y que
  vincula y queda sin plan, cuando escribe, entonces el freno compartido lo
  silencia hasta cumplir los 10 min.
- AC-14: Dado el aviso del 80%, cuando se cruza el umbral, entonces sale una vez
  por período, como hoy (sin regresión de HOS-2783 AC-22).
- AC-15: Dada una base vacía, cuando corre `pnpm db:migrate`, entonces el
  `CHECK` de `kind` acepta `quota_limit_reply`.

## 10. Riesgos

- R-1: **Loop con un bot.** Un autorespondedor que contesta cada mensaje genera
  un intercambio de una respuesta cada 10 min, indefinido. Costo 0 en Meta y en
  IA; ruido en el ledger (purgado a los 30 días). Aceptado por el owner a cambio
  de no silenciar a una persona.
- R-2: **Calidad del número en Meta.** Muchas respuestas a alguien molesto
  pueden terminar en un reporte. Las respuestas siempre contestan un mensaje del
  usuario, nunca se inician; con el freno, riesgo bajo.
- R-3: **Tests de HOS-2783 que afirman silencio después del corte.** Se
  actualizan, no se borran: la aserción pasa a «respuesta fija, o `rate_brake`
  dentro de los 10 min».
- R-4: **`non_text` sigue sin freno** (NG-6): una imagen o audio por segundo
  recibe una respuesta por segundo. Fuera de alcance; si se quiere, el mismo
  freno se aplica en `inbound-processor.ts` en un issue aparte.
- R-5: **Cambio de tarifa de Meta** (§6.7). El freno acota el peor caso.

## 11. Plan de smoke (staging)

1. Usuario de prueba con allowlist; bajar el override de prueba en staging (dato
   de catálogo, no código) para no mandar 50 mensajes.
2. Agotar el cupo: sale el corte con link a planes de la vertical y al panel.
3. Mandar «¿cómo que llegué al límite?» enseguida: sale una respuesta fija.
4. Mandar otro mensaje antes de 10 min: silencio. Esperar 10 min y mandar otro:
   sale otra respuesta fija. En la base: 1 `quota_cut_off`, 2
   `quota_limit_reply`, 0 filas `ai_usage` nuevas desde el corte.
5. Usuario con plan pago agotado: textos mensuales con «Mis complementos».
6. Número sin vincular: dos mensajes con más de 10 min de diferencia reciben dos
   avisos.

La evidencia original está en `.smoke/hos-2783-trial-wa.RESUME.md`, que es un
archivo **local** del clone principal (no está en git).

## 12. Notas de implementación

- Fase 1: `fixed-reply-brake.ts`, migración del `kind`, tests de la ventana.
- Fase 2: gate (`deny_limit_reply`, `rate_brake`, «no está en tu plan» por
  mensaje), handler (`release` si falla el envío), `ANSWER_KINDS`, copy.
- Fase 3: `linking-port.ts` con el freno compartido (HOS-2906).
- Tests: `apps/api/test/whatsapp/gate/whatsapp-assistant-gate.test.ts`,
  `apps/api/test/whatsapp/agent/conversation-handler*.test.ts` y los del
  linking port.
- Mutaciones mínimas: el corte reclamando el freno (rompe AC-2); quitar el
  `release` (rompe AC-5); clave por `userId` en vez de número (rompe AC-12);
  quitar `quota_limit_reply` de `ANSWER_KINDS` (rompe AC-7).
- El PR que complete esta spec lleva `Closes HOS-2921` y `Closes HOS-2906` en el
  body; los intermedios, ninguna palabra mágica.

## 13. Decisiones pendientes del owner

Ninguna. P-1, P-3 y P-4 quedaron decididas el 2026-12-07 (§6.1); P-2 quedó sin
efecto al no haber tope total.

## 14. Linear

Seguimiento canónico: HOS-2921. Absorbe HOS-2906 (número sin vincular).
Relacionados: HOS-2783 (reemplaza la parte «corte y silencio» de G-6), HOS-2185
(asistente de WhatsApp).
