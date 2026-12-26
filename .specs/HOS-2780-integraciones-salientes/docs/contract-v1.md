# Contract v1 — Hospeda → integration clients (owner's source text)

Verbatim copy of the wire-contract sections of the owner's document "Spec 113
— Contrato de integración Hospeda → CRM (v1)" (2026-12-04), kept in its
original language because it is shared with the CRM repository. If the
contract changes, it changes there first and is versioned (`version` of the
event). How Hospeda implements it, and its single internal deviation (`seq`
assigned after commit), are in `../spec.md`.

---

## Entrega HTTP (push)

```
POST {webhook_url}
Content-Type: application/json
X-Hospeda-Event-Id: <uuid del evento>
X-Hospeda-Event-Type: payment.credited
X-Hospeda-Delivery-Id: <uuid de la entrega>
X-Hospeda-Timestamp: <unix seconds>
X-Hospeda-Signature: v1=<hex>
```

- **Cada intento se firma de nuevo** con el timestamp del intento.
- Firma: `HMAC-SHA256(secret, "<timestamp>.<raw body>")` en hex minúscula. Durante una rotación, el header lleva dos firmas separadas por coma: `v1=<nueva>,v1=<anterior>`.
- El consumidor rechaza timestamps con más de 5 minutos de diferencia (anti-replay) y compara en tiempo constante.
- Cuerpo: un único sobre de evento. Máximo 256 KiB.
- Timeout 10 s. 2xx = entregado. 4xx distinto de 408/429 = `failed` con reintentos igual. 5xx, timeout, 408, 429 = reintento.
- Backoff: 1 min, 5 min, 30 min, 2 h, 6 h y después cada 12 h hasta 7 días desde el primer intento; luego `dead`.
- No se garantiza orden de entrega. El consumidor ordena por `seq` y deduplica por `id`. Reentregar un evento ya entregado es válido.

## Feed (pull)

```
GET /api/v1/integrations/events?after=<seq>&limit=<1..500>
x-hospeda-integration-key: <clave del cliente>
```

Respuesta `200`:

```json
{ "events": [ { "...sobre de evento..." } ], "nextAfter": 18452, "hasMore": true }
```

- `after` por defecto 0; orden ascendente por `seq`; `limit` por defecto 200.
- `401` sin clave o clave inválida; `403` cliente inactivo; `400` parámetros inválidos.
- Devuelve solo los tipos a los que el cliente está suscripto.

## Catálogo de planes y precios (lectura)

```
GET /api/v1/integrations/catalog
x-hospeda-integration-key: <clave del cliente>
```

Respuesta `200` (solo planes vendibles y vigentes; `ETag` y soporte de `If-None-Match` → `304`):

```ts
{
  generatedAt: string;
  verticals: Array<{
    vertical: 'accommodation'|'venue'|'experience'|'tourist'|'partner';
    trialDays: number|null;                 // null si la vertical no tiene prueba
    plans: Array<{
      planId; planSlug; planName; planVersionId; rank: number;
      options: Array<{ billingOptionId; billingCycle: string; cycleMonths: number; amountMinor: number; currency: 'ARS' }>;
    }>;
  }>;
  addons: Array<{ addonId; slug; name; chargeKind: 'UNA_VEZ'|'PERIODICO'; cycle|null; priceMinor: number; currency: 'ARS'; compatibleVerticals: string[] }>;
}
```

Evento **`catalog.changed`** (`subject.userId = null`, `subject.vertical` = la vertical afectada o `null`; `data: { reason: 'price_set'|'plan_published'|'plan_retired'|'addon_published'|'addon_retired' }`).

## Sobre de evento

```json
{
  "id": "6f1c2b9e-…",
  "seq": 18452,
  "type": "payment.credited",
  "version": 1,
  "occurredAt": "2026-12-04T15:02:11.000Z",
  "emittedAt": "2026-12-04T15:02:11.420Z",
  "historical": false,
  "naturalKey": "payment.credited:9b2d…",
  "subject": { "userId": "a3e1…", "vertical": "accommodation" },
  "data": { }
}
```

- `subject.vertical`: `accommodation` | `venue` | `experience` | `tourist` | `partner` | `null` (eventos de usuario).
- Importes: enteros en unidades menores (`…Minor`) con `currency` (hoy `ARS`). Fechas: ISO 8601 UTC.
- Campos desconocidos se ignoran del lado consumidor; agregar campos opcionales no cambia la versión. Quitar o cambiar el significado de un campo sube `version`.

## Eventos v1

```ts
type PlanRef = {
  planId: string; planSlug: string; planName: string; planVersionId: string;
  vertical: 'accommodation'|'venue'|'experience'|'tourist'|'partner';
  billingCycle: string;   // valor de BILLING_CYCLES; abierto para ciclos futuros
  cycleMonths: number;    // el CRM decide solo por este número
  listAmountMinor: number;
  monthlyListAmountMinor: number;
  currency: 'ARS';
};
```

1. **`user.created`** / **`user.updated`** (solo cuando cambian estos campos). `subject.vertical = null`.
   `{ userId; email; displayName|null; firstName|null; lastName|null; phones: { mobile|null; whatsapp|null; work|null; home|null }; city|null; region|null; createdAt }`
2. **`listing.created`**, **`listing.updated`** (nombre, ciudad, contacto, slug), **`listing.status_changed`**.
   `{ listingId; vertical; ownerUserId; name; slug; publicUrl|null; city|null; destinationName|null; email|null; phone|null; whatsapp|null; status: 'DRAFT'|'PUBLISHED'|'UNPUBLISHED_BY_BILLING'|'ARCHIVED'|'MODERATED'|'PURGED'; previousStatus|null }`

`trial.*`, `subscription.*` y `payment.*` siempre traen `subject.vertical` no nulo.

3. **`trial.started`**: `{ trialId; startedAt; endsAt }`.
4. **`trial.extended`**: `{ trialId; endsAt; previousEndsAt }`.
5. **`trial.ended`**: `{ trialId; outcome: 'expired'|'converted'; endedAt }`. Cada ciclo de una prueba emite su propio `trial.ended`: la clave natural lleva el `ends_at` del ciclo que terminó, así que la segunda expiración de una prueba reabierta no se descarta como duplicada.
   5b. **`trial.reopened`**: `{ trialId; endsAt; previousEndsAt }`. Un admin reabrió una prueba vencida (`TRIAL_EXPIRED → TRIAL_ACTIVE`); `endsAt` es el nuevo fin y `previousEndsAt` el del ciclo vencido. Mismo formato que `trial.extended`. Una prueba de `partner` no la emite.
6. **`subscription.created`** (`PRINCIPAL` o `COMPLEMENTO`; nunca `LAPIDA`):
   `{ subscriptionId; class; chainId; succeedsSubscriptionId|null; plan: PlanRef|null; addon: { addonId; slug; name; chargeKind; cycle|null; priceMinor }|null; paymentMethod: 'CARD'|'MANUAL'; status }`
7. **`subscription.status_changed`**: `{ subscriptionId; chainId; from; to; cancellationReason|null; serviceEndsAt|null }`.
8. **`subscription.plan_changed`**: `{ chainId; direction: 'upgrade'|'downgrade'; fromSubscriptionId; toSubscriptionId; from: PlanRef; to: PlanRef; effectiveAt }`.
9. **`payment.credited`** (no para cortesías, grants permanentes ni promociones sin pago):
   `{ creditId; paymentId|null; manualPaymentId|null; source: 'card'|'manual'; subscriptionId; chainId; subscriptionClass; sequence: number; kind: 'period'|'proration'; periodStart; periodEnd; creditedAt; plan: PlanRef|null; addonInstanceId|null; chargedAmountMinor: number; currency: 'ARS' }`
10. **`payment.released`**: `{ creditId; subscriptionId; chainId; sequence; reason: 'refund'|'reimputed'|'other'; releasedAt }`.
11. **`payment.refunded`**: `{ creditId|null; paymentId|null; manualPaymentId|null; refundId|null; subscriptionId; chainId; sequence; kind: 'refund'|'chargeback'; amountMinor; partial: boolean; executedAt; currency: 'ARS' }`.
12. **`account.closed`**: `{ userId }`. Desde acá los eventos de ese usuario no traen datos personales.

## Casos borde exigidos

- Pagos con promo: `chargedAmountMinor` es lo cobrado real; `listAmountMinor` y `monthlyListAmountMinor` son precio de lista.
- Suscripción `MANUAL` sin `payment` (solo `manual_payment` `REGISTERED`): `source: 'manual'`, `paymentId: null`, `chargedAmountMinor` = monto de la opción de facturación del período.
- Webhooks de MercadoPago repetidos: un mismo hecho no genera dos `payment.credited`.
- Carga histórica y emisión en vivo concurrentes no duplican.
- Usuario sin ficha publicada, con prueba: válido.
- Partners: sin prueba pero con suscripciones y pagos; se emiten igual.
- El catálogo incluye planes con precio sin prueba, y verticales sin planes vendibles (lista vacía).

## Configuración para el CRM

- Cliente `crm`, suscripto a todos los tipos v1.
- `webhook_url`: `https://crm.hospeda.com.ar/_api/integrations/hospeda/events` en producción; la de staging la da el propietario.
- El propietario carga en el CRM `HOSPEDA_WEBHOOK_SECRET`, `HOSPEDA_INTEGRATION_KEY`, `HOSPEDA_API_URL`.

---

## Addendum aprobado (HOS-2780, D-6) — aprobado por el propietario el 2026-12-05 y sumado al contrato del CRM

13. **`payment.chargeback_reversed`**: un contracargo (`payment.refunded` con `kind: 'chargeback'`) se revirtió a favor de Hospeda. Aditivo, `version` 1.
    `{ creditId|null; markId; paymentId|null; manualPaymentId|null; subscriptionId; chainId; sequence; amountMinor; reversedAt; currency: 'ARS' }`
    - `creditId` (igual que en `payment.refunded`): el `covered_period.id` cuyo `payment_id` / `manual_payment_id` es el pago contracargado, abierto o liberado. `null` solo si ese pago nunca tuvo período cubierto (pago único de una instancia de add-on, cobro duplicado marcado `COBRO_DUPLICADO`, o una `LAPIDA`). `sequence` es la de ese crédito.
    - Se emite cuando un admin cierra la marca `CONTRACARGO` con resultado «Revertido a favor de Hospeda». Si el resultado es «Contracargo firme» no se emite nada.
    - `payment.refunded` con `kind: 'chargeback'` se emite al abrirse la marca: `refundId: null`, `partial: false`, `amountMinor` = monto del pago. Desde el 2026-12-05 es uno por pago contracargado (ver «Un evento por pago contracargado» más abajo).

### Cambio aditivo en el evento 8 (decisión del propietario, 2026-12-05)

8. **`subscription.plan_changed`**: `direction` pasa a `'upgrade'|'downgrade'|'cycle_change'`. Aditivo, `version` 1; el resto de `data` no cambia.
    - `cycle_change`: el suscriptor sigue en el mismo plan (`from.planId === to.planId`) y solo cambia el ciclo de facturación (`from.cycleMonths !== to.cycleMonths`), por ejemplo Pro mensual → Pro anual o al revés. La versión del plan puede diferir (un suscriptor de una versión vieja que pasa a la opción anual de la versión vigente sigue siendo un cambio de ciclo).
    - Si cambia el plan, `direction` sigue siendo el veredicto de verticales (`changeDirection`), con o sin cambio de ciclo: `upgrade` o `downgrade`.
    - Mismo plan y mismo ciclo con otra versión (una migración `PRICE_INCREASE` aplicada por S38) no es `cycle_change`: lleva el veredicto de `changeDirection`.
    - Un consumidor que solo conocía `upgrade`/`downgrade` debe tratar un valor desconocido de `direction` como «cambio sin dirección de plan», no como error.

### Cambio aditivo en el evento 8: `plan_migration` (decisión del propietario, 2026-12-05, D-15)

8. **`subscription.plan_changed`**: `direction` pasa a `'upgrade'|'downgrade'|'cycle_change'|'plan_migration'`. Aditivo, `version` 1; el CRM ya acepta el valor. El resto de `data` no cambia.
    - `plan_migration`: el cambio no lo pidió el suscriptor; lo aplicó Hospeda al ejecutar una migración de plan que lanzó (`PRICE_INCREASE` o `RETIREMENT`). Gana sobre las demás reglas: una migración `PRICE_INCREASE` del mismo plan y el mismo ciclo, o una que además cambia el ciclo, llevan `plan_migration`, no `upgrade` ni `cycle_change`.
    - Los cambios aplicados antes de esta decisión siguen con las reglas anteriores (`upgrade` / `downgrade` / `cycle_change`): no se reconstruye a posteriori cuáles vinieron de una migración.
    - Una sucesión (el suscriptor cambia de plan creando una suscripción nueva) nunca es `plan_migration`.

### Cambio aditivo en los eventos 11 y 13: pagos sin período cubierto (decisión del propietario, 2026-12-05)

11 y 13. **`payment.refunded`** (ambos `kind`) y **`payment.chargeback_reversed`**: `creditId`, `subscriptionId`, `chainId` y `sequence` aceptan `null`. Aditivo, `version` 1; el CRM ya acepta `null` en los cuatro (PR #415 del CRM).
    `payment.refunded`: `{ creditId|null; paymentId|null; manualPaymentId|null; refundId|null; subscriptionId|null; chainId|null; sequence|null; kind: 'refund'|'chargeback'; amountMinor; partial: boolean; executedAt; currency: 'ARS' }`
    `payment.chargeback_reversed`: `{ creditId|null; markId; paymentId|null; manualPaymentId|null; subscriptionId|null; chainId|null; sequence|null; amountMinor; reversedAt; currency: 'ARS' }`
    - Antes, un reembolso o contracargo de un pago que nunca tuvo período cubierto no se emitía. Ahora se emite, y cada uno de los cuatro campos es `null` solo cuando lo que nombra no existe:
      - Pago de una suscripción que nunca acreditó período (un cobro duplicado marcado `COBRO_DUPLICADO`, un pago manual sin crédito): `creditId` y `sequence` en `null`; `subscriptionId` y `chainId` presentes.
      - Pago único de una instancia de add-on (también un contracargo sobre la instancia): los cuatro en `null`. `subject.userId` es el dueño de la instancia.
    - `subject.userId` siempre viene. `subject.vertical` viene siempre salvo en un caso: pago único de una instancia de add-on (`subscriptionId: null`) cuyo producto es compatible con varias verticales y la compra no guardó ninguna, o cuya ficha ya no se puede leer. Ahí `subject.vertical` es `null`. Para el resto de `payment.*` la regla «siempre traen `subject.vertical` no nulo» sigue igual.
    - Una `LAPIDA` (cobro de una autorización desconocida) no tiene usuario: su reembolso o contracargo no se emite por ahora (pregunta abierta del propietario).

### Un evento por pago contracargado (decisión del propietario, 2026-12-05)

11 y 13. **`payment.refunded`** (`kind: 'chargeback'`) y **`payment.chargeback_reversed`**: un evento por cada pago contracargado, no uno por marca. Sin cambio de forma, `version` 1.
    - Si llega un segundo contracargo de otro pago de la misma suscripción mientras la marca `CONTRACARGO` sigue abierta, Hospeda lo suma a esa marca (no abre otra). Antes ese segundo contracargo no emitía nada; ahora emite su propio `payment.refunded` con `kind: 'chargeback'`, con `markId` implícito en la `naturalKey` y su `paymentId` / `manualPaymentId`.
    - `executedAt` (y `occurredAt`) de un contracargo es el momento en que Hospeda registró ESE pago en la marca. Para el primer pago coincide con la apertura de la marca.
    - Cuando la marca se cierra «Revertido a favor de Hospeda», se emite un `payment.chargeback_reversed` por cada pago de la marca, todos con el mismo `markId` y `reversedAt`.
    - `naturalKey`: `payment.refunded:chargeback:<markId>:payment:<paymentId>` o `payment.refunded:chargeback:<markId>:manual_payment:<manualPaymentId>`, y `payment.chargeback_reversed:<markId>:payment:<paymentId>` o `…:<markId>:manual_payment:<manualPaymentId>`. Como siempre, el consumidor deduplica por `id`, no por `naturalKey`.

### Cambio aditivo: acuerdos comerciales (HOS-2211, propuesto)

Un acuerdo comercial es un solo contrato que cubre varias verticales con un único importe. Hospeda lo
informa como **una** suscripción de clase `ACUERDO`. Aditivo, `version` 1. Las suscripciones internas
de cada vertical no emiten ningún evento.

6. **`subscription.created`**: `class` pasa a `'PRINCIPAL'|'COMPLEMENTO'|'ACUERDO'`. Con `ACUERDO`,
   `plan` y `addon` son `null` y viene un campo nuevo, `agreement`, que no aparece en las otras clases:
   `agreement: { agreementId; agreementVersionId; tradeName; amountMinor; currency: 'ARS'; cycleMonths; lines: Array<{ vertical; planId; planName; planVersionId; complements: Array<{ slug; name; quantity }> }>; items: string[] }`
    - `tradeName`: nombre comercial del cliente. `amountMinor`: importe total por ciclo, sin desglose
      por vertical, porque no existe.
    - `lines`: una por vertical. Los planes son privados y no figuran en el catálogo. `complements` son
      los complementos incluidos en el plan; no se cobran aparte ni tienen eventos propios.
    - `items`: beneficios sin cargo en texto libre.
    - Con `paymentMethod: 'MANUAL'` el evento sale cuando Hospeda ofrece el acuerdo, antes del primer
      pago. Con `'CARD'` sale cuando el cliente inicia la autorización.
7. **`subscription.status_changed`**: sin cambio de forma.
9. **`payment.credited`**: `subscriptionClass` acepta `'ACUERDO'`; en ese caso `plan` y
   `addonInstanceId` son `null`. `chargedAmountMinor` es lo cobrado (tarjeta) o el importe del acuerdo
   vigente para el período (pago manual). En un acuerdo de pago manual, `periodEnd` es siempre el
   día 1 de un mes a las 00:00 de Argentina, así que el primer período puede durar más o menos que
   `cycleMonths`.

10, 11 y 13. **`payment.released`**, **`payment.refunded`** y **`payment.chargeback_reversed`**: sin
cambio de forma.

14. **`agreement.version_changed`** (nuevo): bajó el importe de un acuerdo vigente.
    `{ agreementId; subscriptionId; fromVersionId; toVersionId; previousAmountMinor; amountMinor; currency: 'ARS'; effectiveAt }`
    - `subscriptionId` es la misma suscripción `ACUERDO`; no cambia. Las verticales, los complementos y
      los beneficios tampoco cambian. Un aumento o un cambio de composición es un acuerdo nuevo, con su
      propio `subscription.created`.

- **`subject.vertical` es `null` en todos los eventos de un acuerdo.** Es la segunda excepción a la
  regla «`subscription.*` y `payment.*` siempre traen `subject.vertical` no nulo»; `subject.userId`
  viene siempre. Las verticales están en `agreement.lines`. Los eventos 7, 10, 11 y 13 no llevan la
  clase: el consumidor la conoce por el `subscription.created` del mismo `subscriptionId`.
- La `naturalKey` del evento 14 es `agreement.version_changed:<toVersionId>`.
- Los planes privados no emiten `catalog.changed` ni aparecen en `GET /integrations/catalog`.
- Después de `account.closed`, `tradeName` e `items` de ese cliente no traen datos reales.
- El cliente `crm` tiene que estar suscripto a `agreement.version_changed`. El CRM tiene que aceptar la
  clase `ACUERDO`, `subject.vertical: null` y el evento 14 antes de que se cree el primer acuerdo en
  producción.
