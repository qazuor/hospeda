/**
 * Words that never identify a venue or experience by name (HOS-4510):
 * greetings, verbs of wanting and searching, pronouns, filler, generic outing
 * nouns, price, time and company words, and qualifiers that are filters.
 * Accent-free and lower-case, as `toWords` returns them.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.stopwords
 */

const SPANISH =
    'a al algo alguien algun alguna algunas algunos otro otra otros otras cosa cosas ' +
    'tipo onda con sin de del desde en entre para por porque pero si no tambien solo ' +
    'solamente mas menos mejor muy mucho poco bien un una unos unas el la las lo los le ' +
    'les se me te nos yo vos tu usted ustedes nosotros el ella ellos mi mis su sus ' +
    'nuestro nuestra este esta estos estas ese esa eso aquel que como cuando donde cual ' +
    'cuales cuanto cuanta cuantos quien aca alla ahi cerca lejos hola holis buenas ' +
    'buenos buen bueno dia dias tarde tardes noche noches che gracias favor porfa ' +
    'porfavor dale genial listo ok saludos quiero quieres queres quiere queremos quieren ' +
    'queria queriamos querria quisiera quisieramos gustaria encantaria gusta gustan ' +
    'encanta busco buscas buscamos buscando buscar necesito necesitamos necesitando ' +
    'puedo podes puede podemos pueden podria podriamos hacer hago hacemos haciendo andar ' +
    'ando ir voy vas va vamos van yendo salir salida salidas estoy estas estamos estan ' +
    'esta ser sea soy sos somos son es hay haber haya tengo tenes tiene tienen tenemos ' +
    'tenga tengan conocer probar ver pasar disfrutar conseguir reservar pensando pienso ' +
    'planeando recomienda recomendame recomendas recomendar decime mostrame mostrar dame ' +
    'ofrecen ofrece sabes conoces finde fin semana feriado hoy manana ayer ahora proximo ' +
    'proxima atardecer amanecer mediodia temprano hasta gente persona personas grupo ' +
    'amigo amigos amigas familia familiar chicos chicas ninos nenes pareja novia novio ' +
    'solos juntos barato barata economico economica precio precios pesos mil caro lugar ' +
    'lugares zona sitio paseo paseos excursion excursiones actividad actividades ' +
    'experiencia experiencias tour tours recorrido visita comer tomar algo puntuado ' +
    'puntuada puntuacion rio gluten tacc lactosa vegano vegana vegetariano vegetariana ' +
    'wifi internet estacionamiento cochera parking pileta piscina mascotas accesible ';

const ENGLISH =
    'an and any anything are as at be been by can could would will should may might must ' +
    'do does did for from get got give go going want wanted wants like love looking look ' +
    'find finding search searching show tell see need needs try trying book enjoy ' +
    'recommend let lets take make i im my me we us our you your he she they them there ' +
    'here it its is am was were in of on or some something somewhere the to too with ' +
    'without also just maybe really please thanks thank hello hi hey good morning ' +
    'afternoon evening night what where when how which who why this that these those ' +
    'weekend today tonight tomorrow next week day people friends family kids children ' +
    'couple activity activities trip trips ride rides outing experience experiences ' +
    'place places river eat drink cheap under up near ';

const PORTUGUESE =
    'um uma uns umas o os as eu voce voces nos ele ela gente meu minha nosso nossa esse ' +
    'essa isso este esta isto ola oi bom boa dia tarde noite obrigado obrigada favor ' +
    'tambem so mais menos muito pouco algum alguma alguns algumas coisa outro outra ' +
    'quero queria queremos gostaria adoraria procuro procurando procurar busco buscando ' +
    'preciso precisamos estou estamos estar sou somos posso pode podemos podem poderia ' +
    'tem ter tenho tenha temos ha fazer andar ir vou vamos sair conhecer ver aproveitar ' +
    'reservar recomenda recomende mostre mostra onde quando qual quais quanto quanta ' +
    'quem como que aqui ali perto longe com sem em no na nos nas do da dos das de para ' +
    'pra por ou mas se nao sim fim semana feriado hoje amanha agora proximo entardecer ' +
    'amanhecer pessoas pessoa amigos familia criancas casal passeio passeios excursao ' +
    'atividade experiencia lugar comer beber barato rio ';

/** Every word {@link SPANISH}, {@link ENGLISH} and {@link PORTUGUESE} list. */
export const NON_KEY_WORDS: ReadonlySet<string> = new Set(
    `${SPANISH} ${ENGLISH} ${PORTUGUESE}`.split(/\s+/).filter(Boolean)
);
