---
title: "WhatsApp assistant: understand voice messages (speech-to-text), with a cost gate before committing"
linear: HOS-2923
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
---

# Entender audios de WhatsApp

## 1. Resumen

Hoy, si el dueño manda un audio, el asistente contesta «Por ahora solo puedo
leer texto. Escribime tu consulta y te ayudo.» En Argentina mucha gente usa
WhatsApp por audio, y lo vimos en el smoke del 2026-12-07 (paso 17b; el registro, `.smoke/hos-2783-trial-wa.RESUME.md`, es un archivo
local del clone principal y no está en git).

El owner pidió que el asistente entienda audios **salvo que sea muy complejo o
costoso**, y que la spec lo mida antes de comprometerse. Esta spec:

1. Mide costo y complejidad (§5 y §6).
2. Propone un diseño que transcribe el audio con el proveedor que ya usa
   `@repo/ai-core` y lo pasa al agente como si fuera texto.
3. Fija un **criterio go/no-go** (§7) que se evalúa con una prueba técnica
   corta (Fase 0) antes de construir el resto.

**Recomendación:** GO condicionado a la Fase 0, que además elige el proveedor
entre OpenAI y Groq (decisión P-3). El costo estimado es de
centavos de dólar por cada cien audios y la complejidad es moderada, porque casi
todo el camino (gate, agente, respuesta, cupo) ya existe para el texto.

## 2. Problema

- El ingreso clasifica todo lo que no es `text` ni `interactive` como `other`
  y guarda sólo `type = 'other'`, sin el tipo original ni el id del media
  (`apps/api/src/whatsapp/channel/ingest.ts`, `toRowFields`;
  `HANDLED_MESSAGE_TYPES = ['text', 'interactive']` en
  `packages/schemas/src/entities/whatsapp/whatsapp-webhook.schema.ts`).
  El tipo original (`originalType`) se valida pero se tira.
- El procesador contesta `non_text` a todo lo que no es legible **antes** de
  mirar si el número está vinculado
  (`apps/api/src/whatsapp/processing/inbound-processor.ts`, `isReadable` y `dispatchRow`). Hoy un
  audio no consume cupo (verificado en staging, nota de agente en HOS-2923).
- No hay ninguna capacidad de transcripción en `@repo/ai-core`: la interfaz
  `AiProvider` (`packages/ai-core/src/providers/ai-provider.interface.ts`) tiene
  `generateText`, `streamText`, `extractIntent`, `moderate`, `embed` y
  `runAgent`.

## 3. Objetivos

- G-1: Un audio de un número vinculado, con acceso y cupo, se transcribe y el
  agente lo responde **en texto**, igual que si lo hubiera escrito.
- G-2: La transcripción usa un proveedor de `@repo/ai-core` con la credencial
  que ya está en la bóveda (`ai_provider_credentials`), sin env var nueva.
- G-3: El costo de cada transcripción queda medido en `ai_usage` con su propia
  feature, y cuenta para el techo de costo (`checkCostCeiling`).
- G-4: Duración máxima acotada; un audio más largo recibe un texto fijo, sin
  transcribirse.
- G-5: El audio no se guarda en ningún lado: se baja, se transcribe en memoria y
  se descarta. La transcripción sigue la retención de 30 días de los mensajes.
- G-6: Un audio que llega sin acceso, sin cupo o sin vínculo recibe la misma
  respuesta que un texto (no-en-plan, corte o respuesta fija de HOS-2921, aviso de
  vínculo), **sin** transcribirse.

## 4. Fuera de alcance

- NG-1: Responder con audio (text-to-speech). Duplica costo y complejidad, y un
  texto con links es más útil que un audio con links.
- NG-2: Imágenes, videos, documentos, stickers y ubicaciones. Siguen con el
  texto `non_text`.
- NG-3: Guardar el audio original, aunque sea un rato, para auditoría.
- NG-4: Transcribir audios del huésped (las consultas llegan por la web).
- NG-5: Diarización, resumen del audio o detección de idioma más allá de lo que
  devuelva el proveedor.

## 5. Cómo llega un audio desde Meta (Cloud API)

Verificar contra la documentación de Meta al implementar; esto es lo que se
espera y lo que la Fase 0 confirma con un audio real:

1. **Webhook.** El mensaje llega con `type: 'audio'` y
   `audio: { id, mime_type, sha256, voice }`. Una nota de voz grabada en el
   momento trae `voice: true` y `mime_type: 'audio/ogg; codecs=opus'`. El
   webhook **no** trae la duración.
2. **Metadatos del media.** `GET https://graph.facebook.com/<versión>/<media-id>`
   con `Authorization: Bearer <HOSPEDA_WHATSAPP_ACCESS_TOKEN>` devuelve
   `{ url, mime_type, sha256, file_size, id }`. La `url` dura pocos minutos.
3. **Descarga.** `GET <url>` con el **mismo** header `Authorization`. Sin token
   responde 401.
4. **Límites de Meta.** Audio hasta 16 MB. El media queda disponible en Meta por
   un tiempo limitado (días), así que una recuperación tardía puede no
   encontrarlo.

El cliente actual (`apps/api/src/whatsapp/channel/whatsapp-client.ts`) sólo usa
`POST /<phone-number-id>/messages`; se le agregan `getMediaInfo` y
`downloadMedia` con el mismo token, versión (`HOSPEDA_WHATSAPP_GRAPH_API_VERSION`)
y manejo de errores.

**Duración sin pagar por ella.** Como el webhook no trae la duración, el tope se
aplica en dos pasos:

- antes de bajar: `file_size` del paso 2 contra un tope en bytes. Una nota de voz
  Opus pesa del orden de 2 a 4 KB por segundo, así que 2 minutos son unos
  250 a 500 KB; tope propuesto 1 MB (la Fase 0 mide la relación real);
- después de transcribir: `durationInSeconds` del resultado, para el registro y
  para el costo.

## 6. Opciones de speech-to-text y costo

### 6.1 Qué soporta hoy `@repo/ai-core`

- Proveedores: Anthropic (`vercel-anthropic.adapter.ts`) y OpenAI
  (`vercel-openai.adapter.ts`), más cualquier API **compatible con OpenAI** por
  `baseURL` (`apps/api/src/services/ai-service.factory.ts`: «Ollama, LM
  Studio, Together, Groq, DeepSeek, etc.»). Las claves salen de la bóveda.
- SDK: `ai` v6 y `@ai-sdk/openai` v3 (`packages/ai-core/package.json`). El SDK
  trae `experimental_transcribe({ model: openai.transcription('<modelo>'), audio })`,
  que acepta `Uint8Array`/`Buffer` y devuelve `text`, `language`,
  `durationInSeconds` y `segments` (documentación de AI SDK v6, consultada el
  2026-12-07).
- **Anthropic no tiene speech-to-text.** El proveedor tiene que ser OpenAI o uno
  compatible.

### 6.2 Candidatos

Precios de lista aproximados, **a verificar** en la página de cada proveedor al
implementar:

| Opción | Cómo se integra | Costo aprox. por minuto | Español rioplatense | Nota |
|---|---|---|---|---|
| OpenAI `gpt-4o-mini-transcribe` | `openai.transcription(...)` con la credencial de OpenAI | ~USD 0,003 | Bueno | Candidato de la Fase 0 |
| OpenAI `gpt-4o-transcribe` | ídem | ~USD 0,006 | Muy bueno | Respaldo si ninguno de los dos candidatos pasa |
| OpenAI `whisper-1` | ídem | ~USD 0,006 | Bueno | Más viejo; sin ventaja |
| Groq `whisper-large-v3-turbo` | proveedor compatible por `baseURL` | ~USD 0,0007 | Bueno | Candidato de la Fase 0; más barato; hay que confirmar que `createOpenAI({ baseURL }).transcription()` funciona contra Groq |
| Deepgram, AssemblyAI, Google | SDK o HTTP propio | ~USD 0,004 a 0,016 | Variable | Fuera: proveedor nuevo, credencial nueva, nada que reusar |

### 6.3 Estimación de costo

Supuestos: nota de voz promedio de 30 s; tope de 2 min.

- Por audio promedio: 0,5 min × USD 0,003 = **USD 0,0015**.
- Por audio en el tope: 2 min × USD 0,003 = **USD 0,006**.
- 1.000 audios al mes: **~USD 1,50** de transcripción.
- Peor caso con el cupo: un Premium con 300 interacciones, todas audios de 2 min:
  300 × 0,006 = **USD 1,80 por usuario al mes**, acotado por el cupo.
- La respuesta del agente cuesta lo mismo que la de un texto (la transcripción
  entra como texto).

Conclusión: el costo **no** es un bloqueante. Lo que hay que medir es la
calidad con audios reales y la latencia.

## 7. Criterio go/no-go (Fase 0)

Una prueba técnica de 1 o 2 días, sin cambiar el flujo productivo: un script
o test de integración manual que baja audios reales del número de prueba y
transcribe **los mismos 20 audios** con los dos candidatos (decisión P-3 del
owner):

- OpenAI `gpt-4o-mini-transcribe`, con la credencial de OpenAI de la bóveda;
- Groq Whisper (`whisper-large-v3-turbo`), como proveedor compatible por
  `baseURL`, cargado desde el admin.

Se elige el proveedor **por calidad y costo**: el que cumpla los cuatro umbrales;
si los dos los cumplen, el más barato, salvo que el otro entienda al menos 2
audios más de los 20. El resultado (aciertos, latencias y costo de cada uno) se
registra como comentario en HOS-2923.

Umbrales aprobados por el owner (P-5). **GO** si el proveedor elegido cumple los
cuatro:

1. **Calidad:** de 20 notas de voz reales del owner (pedidos típicos: «¿cuántas
   consultas tengo?», «respondele a Juan que sí hay lugar el finde»), el agente
   entiende la intención en **al menos 18**.
2. **Latencia:** descarga + transcripción de un audio de 60 s en menos de **8 s**
   (p95 de 10 corridas), para que la respuesta total quede por debajo de lo que
   hoy tarda un texto más 10 s.
3. **Formato:** el `audio/ogg; codecs=opus` de WhatsApp se transcribe sin
   convertir (no hay `ffmpeg` en la imagen de la API, y agregarlo es otro
   costo).
4. **Costo medido:** el costo real por audio promedio queda por debajo de
   **USD 0,01**.

**NO-GO** si ninguno de los dos cumple 1 o 3 y tampoco `gpt-4o-transcribe` lo
resuelve en la misma Fase 0. En ese caso la spec se cierra con un texto `non_text` mejorado («Todavía
no entiendo audios; escribime…») y queda la medición registrada en el issue.

## 8. Diseño propuesto (si GO)

### 8.1 Decisiones del owner registradas

| Fecha | Decisión |
|---|---|
| 2026-12-07 | Que el asistente entienda audios, salvo que sea muy complejo o costoso; medir antes de comprometerse. |
| 2026-12-07 (P-1) | **Máximo 2 minutos** por audio. Uno más largo recibe un pedido de mandarlo más corto o por escrito. |
| 2026-12-07 (P-2) | **Un audio = una interacción**, sin importar la duración dentro del tope. |
| 2026-12-07 (P-3) | La Fase 0 **compara OpenAI `gpt-4o-mini-transcribe` y Groq Whisper** con los mismos 20 audios y elige por calidad y costo (§7). |
| 2026-12-07 (P-4) | **Nunca se guarda el audio**: se transcribe en memoria y se descarta. Sólo se guarda la transcripción, con la retención de 30 días. Se revisa y actualiza la política de privacidad (proveedor de transcripción). |
| 2026-12-07 (P-5) | Umbrales de la Fase 0 aprobados como están: 18 de 20, menos de 8 s, sin conversión, menos de USD 0,01. |

### 8.2 Ingreso: guardar el audio como tal

- `HANDLED_MESSAGE_TYPES` + `'audio'`; esquema nuevo
  `WhatsAppAudioMessageSchema` (`audio: { id, mime_type, voice? }`).
- `WHATSAPP_INBOUND_TYPES` + `'audio'` y columna nueva nullable
  `media_id varchar(255)` en `whatsapp_inbound_message`
  (`packages/db/src/schemas/whatsapp/whatsapp-inbound-message.dbschema.ts`).
  Migración del `CHECK` de `type` + la columna (carril estructural; número al
  implementar).
- `body` queda `null` hasta la transcripción.

### 8.3 Procesamiento: el audio sigue el camino del texto

- `isReadable` (`inbound-processor.ts`) suma `audio`: el audio pasa por el
  vínculo (un número sin vincular recibe el aviso de vínculo, no un `non_text`)
  y por la conversación.
- En `conversation-handler.ts`, `handleText` se generaliza: para un audio, el
  orden es
  1. ventana de 24 h (como hoy);
  2. **gate** (`evaluateWhatsAppGate`): sin acceso o sin cupo, se
     responde igual que a un texto y **no se transcribe** (no se paga por un
     audio que no se va a contestar);
  3. tope de tamaño (`file_size`); si se pasa, texto fijo
     `WHATSAPP_COPY.audioTooLong` («Tu audio es muy largo para mí. Mandame uno
     de hasta 2 minutos o escribime.»), sin cupo;
  4. descarga + transcripción;
  5. transcripción vacía o fallo → texto fijo `WHATSAPP_COPY.audioNotUnderstood`
     («No te entendí bien el audio. ¿Me lo escribís o lo mandás de nuevo?»), sin
     cupo;
  6. el texto transcripto entra al agente como `text`, igual que hoy.
- La transcripción se guarda en `body` del entrante (para la recuperación y el
  historial), y el historial la guarda como turno del usuario.

### 8.4 Capacidad nueva en `@repo/ai-core`

- Función `transcribeAudio({ provider, model, audio, mediaType, abortSignal })`
  en `packages/ai-core/src/capabilities/` que envuelve `experimental_transcribe`.
  No se agrega a la interfaz `AiProvider` (Anthropic no la puede implementar);
  la expone sólo el adaptador de OpenAI (y los compatibles por `baseURL`).
- Feature nueva `whatsapp_transcription` en `AiFeatureSchema`
  (`packages/schemas/src/entities/ai/ai-provider.schema.ts`), con su
  ruteo de proveedor y modelo en la configuración de IA (`config/resolver.ts`),
  como cualquier otra feature.
- Costo: hoy `MODEL_RATES` (`packages/ai-core/src/usage/model-rates.ts`) es por
  millón de tokens. Se agrega una tarifa por segundo de audio
  (`microUsdPerAudioSecond`, entero en µUSD, sin floats, como el resto) para los
  modelos de transcripción, sobreescribible por `ai_settings.modelRates`. La
  fila `ai_usage` de la transcripción guarda costo y duración; tokens en 0
  cuando el proveedor no los informa.
- La transcripción pasa por `checkCostCeiling` antes de llamarse.

### 8.5 Cupo: un audio es una interacción

- Un audio que el agente responde cuenta **una** interacción, igual que un texto
  (la fila `ai_usage` de `whatsapp_assistant` y la atribución de HOS-2783 no
  cambian). La fila de `whatsapp_transcription` es **costo**, no interacción: el
  gate de WhatsApp cuenta sólo la feature `whatsapp_assistant`.
- Un audio rechazado por largo, ininteligible o fallido no cuenta.
- Decisión P-2 del owner: un audio = una interacción. Con el tope de 2 minutos,
  contar por duración no hace falta.

### 8.6 Privacidad y retención

- El audio vive sólo en memoria del proceso durante la transcripción. No se
  escribe en disco, Cloudinary ni la base.
- La transcripción queda en `whatsapp_inbound_message.body` y en el historial,
  con la retención que ya tienen: 30 días
  (`apps/api/src/cron/jobs/whatsapp-message-retention.job.ts`,
  `MESSAGE_RETENTION_DAYS = 30`).
- Los logs llevan ids, duración y tamaño; nunca el texto ni el audio (como hoy
  con los textos).
- El proveedor recibe el audio. OpenAI declara que no entrena con datos de la
  API y los retiene un tiempo para monitoreo de abuso; hay que confirmarlo al
  implementar (lo mismo para Groq si la Fase 0 lo elige).
- **Decisión P-4 del owner:** se revisa y actualiza la política de privacidad
  para nombrar al proveedor de transcripción y decir que los audios no se
  guardan y la transcripción se guarda 30 días. Es tarea de la Fase 3 y bloquea
  el merge del PR que habilita los audios.

### 8.7 Escrituras dictadas por audio

`reply_inquiry` manda al huésped «exactamente las palabras del dueño». Con un
audio, esas palabras son una **transcripción**, que puede tener errores. La
vista previa actual ya muestra el texto exacto en su propio mensaje antes del
botón Enviar (`buildReplyInquiryPreview`, `apps/api/src/whatsapp/copy.ts`),
así que el dueño lo ve antes de mandarlo. Se agrega una línea al marco de la
vista previa cuando el turno vino de un audio: «Lo transcribí de tu audio:
revisalo antes de enviarlo.»

## 9. Historias de usuario

- H-1: Como dueño, quiero mandarle un audio al asistente y que me conteste, para
  no tener que escribir.
- H-2: Como dueño, si mi audio es muy largo o no se entendió, quiero saberlo,
  para mandarlo de nuevo o escribirlo.
- H-3: Como dueño que dicta una respuesta a un huésped, quiero ver el texto
  transcripto antes de que salga.
- H-4: Como owner de Hospeda, quiero que el costo de transcribir quede medido y
  acotado, para que no se dispare.

## 10. Criterios de aceptación

- AC-1: Dado un webhook con `type: 'audio'`, cuando se ingesta, entonces la fila
  queda con `type = 'audio'`, `media_id` = el id de Meta y `body = null`.
- AC-2: Dado un audio de un número sin vincular, cuando se procesa, entonces
  recibe el aviso de vínculo (no `non_text`) y no se descarga nada.
- AC-3: Dado un audio de un usuario sin cupo, cuando se procesa, entonces recibe
  el corte o la respuesta fija (HOS-2921) y no hay llamada de descarga ni de
  transcripción (fakes con contador en 0).
- AC-4: Dado un audio con `file_size` mayor al tope, cuando se procesa, entonces
  recibe `audioTooLong`, no se transcribe y no cuenta interacción.
- AC-5: Dado un audio válido y un transcriptor fake que devuelve «¿cuántas
  consultas tengo?», cuando se procesa, entonces el agente recibe ese texto,
  responde, se graba una fila `ai_usage` `whatsapp_assistant` (la interacción) y
  una `whatsapp_transcription` con `durationInSeconds` y costo > 0.
- AC-6: Dado un transcriptor que falla o devuelve texto vacío, cuando se
  procesa, entonces recibe `audioNotUnderstood` y no cuenta interacción.
- AC-7: Dado un audio procesado, cuando se busca el audio en disco, base o
  logs, entonces no está; la transcripción está sólo en `body` y el historial.
- AC-8: Dado un turno de audio que llama a `reply_inquiry`, cuando se arma la
  vista previa, entonces trae la línea «Lo transcribí de tu audio…» y el texto
  exacto en su propio mensaje.
- AC-9: Dado el techo de costo alcanzado, cuando llega un audio, entonces no se
  transcribe y recibe `internalFailure` (como cualquier corrida que no arranca).
- AC-10: Dada una imagen, cuando se procesa, entonces sigue recibiendo
  `non_text` (sin regresión).

## 11. Riesgos

- R-1: **Calidad en audios con ruido o lunfardo.** La Fase 0 lo mide con audios
  reales; si falla, se prueba `gpt-4o-transcribe`.
- R-2: **Latencia.** Descarga + transcripción + agente puede superar el lease
  del entrante (`93ea8ca627`, «bound a WhatsApp turn inside the inbound row
  lease»). El timeout del turno tiene que incluir la transcripción.
- R-3: **Media vencido en una recuperación tardía.** Si Meta ya no lo tiene,
  se responde `audioNotUnderstood` y se termina la fila.
- R-4: **Texto dictado mal transcripto que llega a un huésped.** Mitigado por la
  vista previa con el texto exacto y la línea de aviso (§8.7).
- R-5: **API experimental del SDK** (`experimental_transcribe`). Puede cambiar de
  nombre en una versión menor; queda envuelta en una sola función de ai-core.
- R-6: **Costo fuera de control** si cambia el precio del proveedor. Acotado por
  el cupo de interacciones, el tope de duración y el techo de costo.

## 12. Plan de smoke (staging)

1. Nota de voz de 5 s con una pregunta («¿cuántas consultas tengo?») → respuesta
   en texto correcta; en la base: `type = 'audio'`, `body` con la transcripción,
   filas `whatsapp_assistant` y `whatsapp_transcription`.
2. Nota de voz dictando una respuesta a una consulta → vista previa con la línea
   de aviso y el texto exacto; Enviar la manda.
3. Audio de más de 2 minutos → `audioTooLong`, sin fila de transcripción.
4. Audio desde un número sin vincular → aviso de vínculo.
5. Audio con el cupo agotado → corte o respuesta fija, sin fila de transcripción.

## 13. Notas de implementación

- Fase 0: prueba técnica y decisión go/no-go (§7). Resultado registrado como
  comentario en HOS-2923.
- Fase 1: esquema del webhook, migración (`type`, `media_id`), ingreso.
- Fase 2: cliente de media (`getMediaInfo`, `downloadMedia`), capacidad
  `transcribeAudio`, feature y tarifa.
- Fase 3: handler, copy, vista previa, tests y actualización de la política
  de privacidad (P-4).
- Un valor nuevo de `AiFeatureSchema` rompe guards congelados (inventarios de
  features, cobertura de ruteo en `config/feature-coverage.ts`); correr
  `pnpm check:guards` y las suites de `@repo/schemas` y `@repo/ai-core` afectadas.
- Sin env vars nuevas: la credencial de OpenAI ya está en la bóveda. Si se elige
  Groq, se carga como proveedor compatible desde el admin, tampoco es env var.

## 14. Decisiones pendientes del owner

Ninguna. P-1 a P-5 quedaron decididas el 2026-12-07 (§8.1). Lo único que queda
abierto es el resultado de la Fase 0 (qué proveedor, y si es GO), que se decide
con los umbrales ya aprobados.

## 15. Linear

Seguimiento canónico: HOS-2923. Relacionados: HOS-2921 (un audio sin cupo, sin
plan o sin vínculo recibe la respuesta fija sin transcribirse), HOS-2185
(asistente de WhatsApp), HOS-2783 (cupo y atribución). Evidencia:
`.smoke/hos-2783-trial-wa.RESUME.md`, paso 17b (archivo local del clone
principal, no está en git).
