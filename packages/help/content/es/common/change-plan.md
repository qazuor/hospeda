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
reviewedAt: "2026-12-27"
---

## Qué podés hacer

Cambiar el plan o la frecuencia de cobro de una suscripción activa desde {{link:subscription|Suscripción}}.

Ver y descargar tus recibos de pago desde {{link:page:accountReceipts|la pestaña «Recibos»}} de {{link:subscription|Suscripción}}.

Comparar los planes en {{link:plans:accommodation|planes para alojamientos}}, {{link:plans:venue|planes para comercios}} o {{link:plans:experience|planes para experiencias}}.

## Cómo se hace

1. Entrá a «Suscripción». Ahí ves tus suscripciones, el estado de cada una y el resumen de tu prueba gratis.
2. En la suscripción activa, tocá «Cambiar de plan».
3. Elegí el período arriba, «Mensual» o «Anual». Cada plan muestra su precio y lo que incluye («Ver todo lo que incluye» muestra el resto). Tu plan actual lleva la marca «Plan actual» en el período en que lo pagás. En el otro período, ese mismo plan dice «Cambiar período de cobro»: cambia solo cada cuánto se te cobra. Para pasar a otro plan, tocá «Cambiar a este plan» en el que quieras.
4. Antes de confirmar, leé qué pasa. Si hay que autorizar en Mercado Pago, ves el importe y la fecha del primer cobro; tu plan actual sigue hasta que autorices. Si el cambio se programa, ves desde qué fecha rige, cuánto vas a pagar y cuántas fichas dejan de verse si el plan nuevo permite menos (las últimas que publicaste). También ves lo que perdés.
5. Ingresá el correo con el que vas a pagar en Mercado Pago y tocá «Confirmar cambio».
6. Si «Cambiar de plan» no aparece o el sitio dice que no se puede, te explica el motivo: un pago pendiente, la suscripción pausada, un cambio ya programado o que todavía no llegó la fecha en que podés cambiar.
   Con tarjeta, un cambio programado que no empezó se deshace con «Cancelar el cambio programado».
7. Tus recibos están en la pestaña «Recibos»: «Ver» abre el PDF y «Descargar» lo guarda. La pestaña sigue aunque ya no tengas una suscripción activa, si hubo pagos.
8. Para dejar de pagar, usá «Dar de baja». Con la suscripción activa, seguís con el servicio hasta la fecha que te muestra. Con un pago pendiente, suspendida o en pausa, puede terminar ese mismo día: leé el aviso antes de confirmar.

## Qué esperar

- Si tu suscripción terminó, queda una tarjeta con la fecha. «Volver a suscribirme» aparece cuando Mercado Pago confirma que cortó el cobro. Antes ves «Volver a comprobar». Si igual elegís un plan desde la página de planes, el formulario te avisa que podrías pagar dos veces.
- Si ya pagaste antes, el formulario puede mostrarte el correo de la cuenta de Mercado Pago con la que pagaste la última vez. Si Mercado Pago te dice que tu e-mail no coincide, entraste con otra cuenta: usá «Usar otro email» y cargá el de la cuenta que querés usar.
- Si el correo con el que vas a pagar lleva un «+», el formulario te avisa antes de enviar que Mercado Pago no lo acepta.
- El recibo se abre solo con la cuenta que hizo el pago y no es una factura.

## Qué NO esperar

- Cambiar de plan con un pago pendiente, con la suscripción pausada o con otro cambio ya programado.
- Deshacer una baja. Cuando termine el servicio podés suscribirte de nuevo.

## Problemas comunes

### No aparece el botón para cambiar {#no-aparece}

El sitio te explica el motivo. Si lo que querés es sumar algo puntual, quizás te sirva {{article:addons|un complemento}}.

### No pudieron cobrar mi cuota {#cobro-fallido}

Si pagás con tarjeta, tocá «Actualizar medio de pago»: se abre Mercado Pago, donde elegís otro medio en la suscripción de Hospeda. Al cambiarlo, el cobro se vuelve a intentar en el momento, aunque puede no entrar. Hacelo antes de la fecha del aviso.

### Mi suscripción está suspendida {#suspendida}

Si pagás con tarjeta, tocá «Volver a suscribirme». Damos de baja la suspendida (termina hoy, sin vuelta atrás, y se cancelan sus complementos automáticos) y te llevamos a los planes, al precio de hoy. Si te avisamos que Mercado Pago no confirmó el corte del cobro, revisá ahí que figure cancelada antes de elegir.

Si pagás las cuotas a mano, pagá la pendiente.

### Me rechazaron el primer pago {#pago-rechazado}

Por unos días, «Suscripción» muestra el aviso con la causa y el botón para volver a intentarlo. Si Mercado Pago no aceptó el email con el que pagabas, el aviso te pide que escribas el de tu cuenta de Mercado Pago y probés de nuevo con «Probar de nuevo». Mercado Pago no acepta emails con «+» (un alias de tu casilla): usá el email de tu cuenta sin el alias. Si el aviso dice que el email es de una cuenta de otro país, usá el email de una cuenta de Mercado Pago Argentina. En otros casos ves un mensaje general, la opción de reintentar, «Cancelar este intento» (solo cuando se puede cancelar sin riesgo) y un enlace para escribirnos por WhatsApp. Cuando ese aviso deja de aparecer, si en esa categoría no tenés otra suscripción activa, aparece «Empezar de nuevo» para elegir el plan otra vez.

### Volví de Mercado Pago y no veo mi plan {#volvi-de-mercado-pago}

Al volver de Mercado Pago, «Suscripción» oculta las acciones de la tarjeta mientras se verifica el pago. Cuando se confirma, la página se actualiza sola una vez. Si pasan unos 2 minutos sin confirmación, ves un aviso y las acciones vuelven a estar disponibles. Si ya pagaste, no canceles el intento: la confirmación puede tardar unos minutos más.

### Mi plan no incluye el calendario {#sin-calendario}

Mirá {{article:calendar|el calendario de ocupación}} para saber qué depende del plan.
