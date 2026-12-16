---
id: change-plan
title: "Cambiar de plan"
summary: "Cómo pasar a otro plan o frecuencia de cobro, cuándo rige el cambio, por qué a veces no se puede y dónde ver o descargar tus recibos."
audiences:
  - host
  - venue
  - experience
verticals:
  - accommodation
  - venue
  - experience
keywords:
  - "mi plan"
  - "cambiar de plan"
  - "cambiar plan"
  - "planes y precios"
  - "suscripcion"
  - "upgrade"
  - "mejorar plan"
  - "bajar de plan"
  - "cancelar suscripcion"
  - "dar de baja la suscripcion"
  - "recibo"
  - "recibos"
  - "comprobante"
  - "descargar recibo"
destinations:
  - kind: subscription
    label: "Suscripción"
  - kind: plans
    vertical: accommodation
    label: "Planes para alojamientos"
  - kind: plans
    vertical: venue
    label: "Planes para comercios"
  - kind: plans
    vertical: experience
    label: "Planes para experiencias"
public: false
related:
  - owner-promotions
  - addons
  - publish-requirements
  - calendar
covers:
  - "page:mi-cuenta/suscripcion"
  - "page:mi-cuenta/recibos"
  - "page:planes/anfitriones"
  - "page:planes/comer-y-salir"
  - "page:planes/experiencias"
  - "file:apps/web/src/components/account/PlanChangeOffer.client.tsx"
entryFor:
  - "page:mi-cuenta/suscripcion"
  - "page:mi-cuenta/recibos"
reviewedAt: "2026-12-16"
---

## Qué podés hacer

Cambiar el plan o la frecuencia de cobro de una suscripción activa desde {{link:subscription|Suscripción}}.

Ver y descargar tus recibos de pago desde {{link:page:accountReceipts|la pestaña «Recibos»}} de {{link:subscription|Suscripción}}.

Comparar los planes en {{link:plans:accommodation|planes para alojamientos}}, {{link:plans:venue|planes para comercios}} o {{link:plans:experience|planes para experiencias}}.

## Cómo se hace

1. Entrá a «Suscripción». Ahí ves tus suscripciones, el estado de cada una y el resumen de tu prueba gratis.
2. En la suscripción activa, tocá «Cambiar de plan».
3. Elegí el período arriba, «Mensual» o «Anual». Debajo ves una tarjeta por plan, con su precio para ese período y lo que incluye: los beneficios y los límites (si son muchos, «Ver todo lo que incluye» muestra el resto). Tu plan actual lleva la marca «Plan actual» en el período en que lo pagás. En el otro período, ese mismo plan dice «Cambiar período de cobro»: cambia solo cada cuánto se te cobra. Para pasar a otro plan, tocá «Cambiar a este plan» en el que quieras.
4. Leé cómo funciona el cambio: si requiere autorización, vas a hacer el pago en Mercado Pago y tu plan actual sigue hasta que autorices; si se programa, ves la fecha exacta desde la que rige el plan nuevo.
5. Ingresá el correo con el que vas a pagar en Mercado Pago y tocá «Confirmar cambio».
6. Si «Cambiar de plan» no aparece o el sitio dice que no se puede, te explica el motivo: un pago pendiente, la suscripción pausada, un cambio ya programado o que todavía no llegó la fecha en que podés cambiar.
7. Para ver o descargar un recibo, abrí la pestaña «Recibos», junto a «Plan» y «Complementos». Cada recibo muestra su fecha y su importe. «Ver» abre el PDF en otra pestaña del navegador y «Descargar» guarda el archivo, sin salir de la página. La pestaña «Recibos» también aparece si ya no tenés una suscripción activa pero tenés recibos de pagos anteriores.
8. Para dejar de pagar, usá «Dar de baja» en la misma suscripción: se corta el cobro automático y seguís con el servicio hasta el final del período pago.

## Qué esperar

- Si el cambio requiere autorización, hacés el pago en Mercado Pago y tu plan actual sigue hasta que autorices.
- Si el cambio se programa, ves la fecha exacta desde la que rige.
- Si ya pagaste antes, el formulario puede mostrarte el correo de la cuenta de Mercado Pago con la que pagaste la última vez. Si Mercado Pago te dice que tu e-mail no coincide, entraste con otra cuenta: usá «Usar otro email» y cargá el de la cuenta que querés usar.
- Si el correo con el que vas a pagar lleva un «+», el formulario te avisa antes de enviar que Mercado Pago no lo acepta.
- Los importes se ven en cada tarjeta de plan y en la página de planes.
- La pestaña «Recibos» lista tus recibos, del más reciente al más antiguo. El comprobante se abre o se descarga en PDF solo con la cuenta que hizo el pago, y no es una factura. Si todavía no hiciste ningún pago, la pestaña te avisa que no hay recibos; si no se pudo cargar la lista, te lo dice y podés reintentar.

## Qué NO esperar

- Cambiar de plan con un pago pendiente, con la suscripción pausada o con otro cambio ya programado.
- Que dar de baja la suscripción corte el servicio en el acto: seguís hasta el final del período pago.

## Problemas comunes

### No aparece el botón para cambiar {#no-aparece}

El sitio te explica el motivo. Si lo que querés es sumar algo puntual, quizás te sirva {{article:addons|un complemento}}.

### Me rechazaron el primer pago {#pago-rechazado}

Durante unos días después del rechazo, «Suscripción» te muestra el aviso con la causa y el botón para volver a intentarlo. Si Mercado Pago no aceptó el email con el que pagabas, el aviso te pide que escribas el de tu cuenta de Mercado Pago y probés de nuevo con «Probar de nuevo». Mercado Pago no acepta emails con «+» (un alias de tu casilla): usá el email de tu cuenta sin el alias. Si el aviso dice que el email es de una cuenta de otro país, usá el email de una cuenta de Mercado Pago Argentina. En otros casos ves un mensaje general, la opción de reintentar, «Cancelar este intento» (solo cuando se puede cancelar sin riesgo) y un enlace para escribirnos por WhatsApp. Cuando ese aviso deja de aparecer, si en esa categoría no tenés otra suscripción activa, aparece «Empezar de nuevo» para elegir el plan otra vez.

### Volví de Mercado Pago y no veo mi plan {#volvi-de-mercado-pago}

Al volver de Mercado Pago, «Suscripción» oculta las acciones de la tarjeta mientras se verifica el pago. Cuando se confirma, la página se actualiza sola una vez. Si pasan unos 2 minutos sin confirmación, ves un aviso y las acciones vuelven a estar disponibles. Si ya pagaste, no canceles el intento: la confirmación puede tardar unos minutos más.

### Mi plan no incluye el calendario {#sin-calendario}

Mirá {{article:calendar|el calendario de ocupación}} para saber qué depende del plan.
