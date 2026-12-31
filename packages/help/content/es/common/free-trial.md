---
id: free-trial
title: "Cómo funciona la prueba gratis"
summary: "Empieza sola al publicar tu primera ficha, no pide tarjeta y la da Hospeda. Qué incluye, dónde ves cuánto te queda y qué pasa cuando termina."
audiences:
  - host
  - venue
  - experience
verticals:
  - accommodation
  - venue
  - experience
keywords:
  - "prueba gratis"
  - "prueba gratuita"
  - "periodo de prueba"
  - "probar gratis"
  - "pruebo gratis"
  - "cuanto dura la prueba"
  - "termina la prueba"
  - "se vencio la prueba"
  - "vencio mi prueba"
  - "empezar la prueba"
  - "empiezo la prueba"
  - "extiendo la prueba"
  - "cuanto cuesta la prueba"
  - "extender la prueba"
  - "trial"
destinations:
  - kind: subscription
    label: "Mi suscripción"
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
  - publish-requirements
  - change-plan
  - pause-resume
  - featured-listing
  - referrals
covers:
  - "entitlement:activate_trial"
  - "activation:accommodation"
  - "activation:venue"
  - "activation:experience"
  - "file:apps/web/src/components/account/TrialSummary.astro"
  - "file:packages/verticals/src/trial/trial-start.ts"
  - "file:packages/verticals/src/trial/trial-extension.ts"
  - "file:apps/web/src/pages/[lang]/mi-cuenta/suscripcion/index.astro"
entryFor: []
reviewedAt: "2026-12-31"
---

## Qué podés hacer

Probar Hospeda gratis antes de pagar. La prueba arranca sola cuando publicás tu primera ficha de un tipo (alojamiento, comercio o experiencia), no pide tarjeta y la da Hospeda, no Mercado Pago.

## Cómo se hace

1. Creá tu ficha y completá lo que hace falta para publicarla. Mirá {{article:publish-requirements|qué hace falta para publicar}}.
2. Publicala: en ese momento arranca la prueba gratis de ese tipo de ficha.
3. Mirá cuánto te queda en {{link:subscription|Mi suscripción}}, en «Tu prueba gratis de …», arriba de todo mientras está en curso: ahí ves los días en total, de dónde vienen y las fechas de inicio y fin.
4. Si tenés un código promocional para extender la prueba, cargalo en esa misma página, en «¿Tenés una prueba activa?», y tocá «Canjear código».
5. Antes de que termine, elegí un plan con «Elegí tu plan» para que tu ficha siga publicada.

## Qué esperar

- Hay una prueba por persona y por tipo de ficha. Un correo que ya usó la prueba de un tipo no la vuelve a tener.
- Durante la prueba tenés las funciones del plan más completo de ese tipo de ficha, con los cupos del plan más simple. La ficha no se destaca: mirá {{article:featured-listing|destacar tu ficha}}.
- Despublicar no frena la prueba: los días siguen corriendo.
- Te avisamos por correo a medida que se acerca el final.
- Cuando termina, tu ficha deja de verse en el sitio. Tus fotos y tus datos quedan guardados por un tiempo, no para siempre: la volvés a publicar eligiendo un plan. Mirá {{article:pause-resume|pausar y volver a publicar}} y {{article:delete-listing|eliminar una publicación}}.
- Con una propuesta de acuerdo sin responder no se inicia ninguna prueba: primero hay que elegir cómo seguir con la propuesta.
- Si pagás un plan durante la prueba, la prueba se cierra cuando se confirma el pago.
- Si ese tipo de ficha ya tiene un plan vigente, sea pagado o bonificado por Hospeda, el aviso de prueba terminada no aparece en «Mi suscripción». Tampoco si ahí ves la tarjeta de una suscripción que terminó.
- Si Hospeda te reabre una prueba vencida, en el bloque de tu prueba ves los días sumados como «Reapertura», y los días en que estuvo vencida aparte, como «Sin cobertura»: esos no cuentan como días de prueba.

## Qué NO esperar

- Una prueba de Mercado Pago ni un cobro automático al terminar: la prueba es de Hospeda y no pide tarjeta.
- Una segunda prueba del mismo tipo de ficha.
- Que la prueba arranque si ya pagaste un plan antes de publicar.
- Prueba gratis para los planes de aliados.

## Problemas comunes

### Dice «Se te venció la prueba gratuita» {#vencida}

La prueba de ese tipo de ficha ya terminó. Elegí un plan para volver a publicar: mirá {{article:change-plan|cómo elegir o cambiar tu plan}}.

### No me deja publicar y me pide un plan {#sin-prueba}

Si ya usaste la prueba de ese tipo de ficha, no hay una nueva: el sitio no publica la ficha y te pide elegir un plan. Si no es tu caso, escribinos desde {{article:help-center|el centro de ayuda}}.

### El código no me deja extender la prueba {#codigo}

Solo se extiende una prueba en curso, y hay un tope de días que se pueden sumar.
