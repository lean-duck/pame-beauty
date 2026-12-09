// Llamadas a Claude directo desde el celular (uso personal, la API key queda guardada en el dispositivo).
// SDK incluido en el repo (bundle de esm.sh) para no depender de un CDN al abrir la app.
import Anthropic from './vendor/anthropic-sdk-1.14.0.mjs';
import { getKV, put as dbPut, uid } from './db.js';
import { ROUTINE_TYPES } from './routine-types.js';
import { profileText } from './profile.js';
import { ALL_TYPE_IDS, TAXONOMY, CATEGORY_ORDER, typeOf, typeInfo } from './taxonomy.js';
export { ROUTINE_TYPES, profileText };

// Para gastar menos, cada tarea usa el modelo justo:
// - MAIN: consejos y criterio (rutinas, consultas, combinaciones, fotos, análisis de ingredientes).
// - SEARCH: búsquedas web (precios, listas de ingredientes, fotos oficiales, novedades). Mitad de precio.
// - CHEAP: pasar a JSON lo que ya se investigó y probar la key. Muchísimo más barato.
const MAIN = 'claude-opus-5-5';
const SEARCH = 'claude-sonnet-5-5';
const CHEAP = 'claude-haiku-5-5';

// ---------- Consumo ----------
// Precios públicos en US$ por millón de tokens (diciembre 2026). La búsqueda web cuesta US$ 10 cada 1000.
// Sirve para estimar: el valor exacto está en console.anthropic.com → Usage.
export const PRICES = {
  'claude-opus-5-5': { in: 4, out: 20, name: 'Opus 5.5' },
  'claude-sonnet-5-5': { in: 2, out: 10, name: 'Sonnet 5.5' },
  'claude-haiku-5-5': { in: 0.10, out: 0.50, name: 'Haiku 5.5' },
  'claude-opus-5': { in: 5, out: 25, name: 'Opus 5' },
  'claude-opus-4-8': { in: 5, out: 25, name: 'Opus 4.8' },
  'claude-sonnet-5': { in: 2, out: 10, name: 'Sonnet 5' },
};
export const SEARCH_PRICE = 0.01;
const priceOf = model => PRICES[model] || PRICES[Object.keys(PRICES).find(k => model?.startsWith(k))] || PRICES[MAIN];
export function costOf(u) {
  const pr = priceOf(u.model);
  return (u.input * pr.in + u.cacheWrite * pr.in * 1.25 + u.cacheRead * pr.in * 0.05 + u.output * pr.out) / 1e6
    + u.searches * SEARCH_PRICE;
}
async function recordUsage(feature, responses) {
  const u = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, searches: 0, fetches: 0 };
  for (const r of responses) {
    const x = r.usage || {};
    u.input += x.input_tokens || 0;
    u.output += x.output_tokens || 0;
    u.cacheWrite += x.cache_creation_input_tokens || 0;
    u.cacheRead += x.cache_read_input_tokens || 0;
    u.searches += x.server_tool_use?.web_search_requests || 0;
    u.fetches += x.server_tool_use?.web_fetch_requests || 0;
  }
  const entry = { id: uid(), createdAt: Date.now(), feature, model: responses.at(-1)?.model || '', ...u };
  entry.cost = costOf(entry);
  try { await dbPut('usage', entry); } catch (e) { console.warn('No se pudo registrar el consumo', e); }
}

const BASE_SYSTEM = `Sos la asesora personal de belleza de Pame: maquillaje, cuidado de la piel y cuidado del pelo.
Hablás en español rioplatense, cálida y directa, sin vueltas ni relleno.
Das consejos prácticos y seguros: si algo puede irritar, mezclarse mal o requiere consultar a un dermatólogo, lo decís con claridad.
No inventás datos de productos: si no estás segura de algo (ingredientes exactos, tono), lo aclarás.
Si el perfil indica el sexo, adaptá las recomendaciones a las diferencias de piel y pelo (por ejemplo, afeitado y piel más grasa en hombres; cambios hormonales en mujeres), sin estereotipos de estilo.
REGLA DE SORPRESA: Pame tiene un calendario de adviento y quiere que cada día sea sorpresa. Nunca busques, menciones ni adelantes el contenido de calendarios de adviento, ni sugieras productos "que podrían venir" en uno. Solo hablás de productos que ya están en su inventario.`;

export class AIError extends Error {}

async function client() {
  const apiKey = await getKV('apiKey');
  if (!apiKey) throw new AIError('Falta configurar la API key en Ajustes.');
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

// Llamada genérica. Si hay schema devuelve el objeto JSON; si no, el texto.
async function ask({ system = '', content, schema, tools, effort = 'medium', maxTokens = 16000, model = MAIN, feature = 'Otros' }) {
  const c = await client();
  const messages = [{ role: 'user', content }];
  const params = {
    model,
    max_tokens: maxTokens,
    system: BASE_SYSTEM + (system ? '\n\n' + system : ''),
    messages,
    output_config: { effort, ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
    // Haiku no tiene modelo de respaldo del lado del servidor.
    ...(model === CHEAP ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
    ...(tools ? { tools } : {}),
  };

  let response;
  const responses = [];
  try {
    for (let i = 0; i < 5; i++) {
      response = await c.beta.messages.create(params);
      responses.push(response);
      // Las búsquedas web largas pueden pausar el turno: se reenvía para que continúe.
      if (response.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: response.content });
    }
  } catch (err) {
    if (responses.length) recordUsage(feature, responses);
    throw new AIError(friendlyError(err));
  }
  recordUsage(feature, responses);

  if (response.stop_reason === 'refusal') {
    throw new AIError('Claude no pudo responder esta consulta. Probá reformularla.');
  }
  if (response.stop_reason === 'max_tokens') {
    throw new AIError('La respuesta quedó cortada. Probá con una consulta más acotada.');
  }
  const text = response.content.filter(b => b.type === 'text').map(b => b.text).join('');
  if (!schema) return text.trim();
  try {
    return JSON.parse(text);
  } catch {
    throw new AIError('La respuesta no vino en el formato esperado. Probá de nuevo.');
  }
}

function friendlyError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'La API key no es válida. Revisala en Ajustes.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'La API key no tiene permiso para este modelo.';
  const msg = err?.message || '';
  // Tope de gasto configurado en la consola de Anthropic (puede venir como 400 o 429).
  if (/usage limit/i.test(msg)) {
    const until = msg.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
    const fecha = until ? new Date(until + 'T12:00:00').toLocaleDateString('es-AR', { day: 'numeric', month: 'long' }) : '';
    return `Se llegó al tope de gasto mensual de la API${fecha ? ` (se renueva el ${fecha})` : ''}. Para seguir antes, hay que subir el límite en console.anthropic.com → Settings → Limits.`;
  }
  if (err instanceof Anthropic.RateLimitError) return 'Demasiadas consultas seguidas. Esperá un minuto y probá de nuevo.';
  if (err instanceof Anthropic.BadRequestError) {
    if (/credit|billing/i.test(msg)) return 'La cuenta de la API no tiene saldo. Cargá crédito en console.anthropic.com.';
    return 'La consulta no se pudo procesar: ' + msg;
  }
  if (err instanceof Anthropic.APIConnectionError) return 'Sin conexión. Revisá internet y probá de nuevo.';
  if (err instanceof Anthropic.APIError) return 'Error del servicio (' + (err.status ?? '?') + '). Probá en un rato.';
  return err?.message || 'Error inesperado.';
}

// ---------- Contexto compartido ----------
const contextText = (profile, products, reactions) =>
  `${profileText(profile)}\n\n${inventoryText(products)}${reactions ? `\n\n${reactions}` : ''}`;

export function inventoryText(products) {
  if (!products.length) return 'Inventario: vacío.';
  const ing = p => {
    const g = p.ingredients;
    if (!g?.encontrado) return '-';
    const keys = (g.destacados || []).filter(d => ['estrella', 'precaución', 'evitar'].includes(d.valoracion)).map(d => d.nombre).slice(0, 5);
    return [`embarazo: ${g.embarazo}`, ...(g.alertas || []), keys.length ? `clave: ${keys.join(', ')}` : ''].filter(Boolean).join('; ');
  };
  return 'Inventario actual (id | producto | marca | categoría | tipo | estado | ingredientes):\n' +
    products.map(p => `${p.id} | ${p.name} | ${p.brand || '-'} | ${p.category} | ${typeInfo(typeOf(p))?.label || p.subcategory || '-'} | ${p.status || 'en uso'} | ${ing(p)}`).join('\n');
}

const TYPE_GUIDE = CATEGORY_ORDER.map(c =>
  `${c}: ` + TAXONOMY[c].types.map(([id, label]) => `${id} (${label})`).join(', ')).join('\n');

export async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
const imageBlock = async blob => ({
  type: 'image',
  source: { type: 'base64', media_type: blob.type || 'image/jpeg', data: await blobToBase64(blob) },
});

// ---------- Esquemas ----------
const str = { type: 'string' };
const strArr = { type: 'array', items: str };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

const PRODUCT_SCHEMA = obj({
  nombre: str,
  marca: str,
  categoria: { type: 'string', enum: ['maquillaje', 'piel', 'pelo', 'cuerpo', 'uñas', 'perfume', 'herramienta', 'otro'] },
  subcategoria: str,
  tipo: { type: 'string', enum: ALL_TYPE_IDS },
  tono_o_variante: str,
  contenido_neto: str,
  confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
  para_que_sirve: str,
  como_se_usa: str,
  ingredientes_clave: strArr,
  ideal_para: str,
  momento: { type: 'string', enum: ['mañana', 'noche', 'ambos', 'ocasional'] },
  precauciones: str,
  vence_abierto_meses: { type: 'integer' },
  posible_duplicado_id: str,
});

// ---------- Funciones de la app ----------
export async function analyzePhoto(photo, { profile, products, reactions }) {
  const res = await ask({ feature: 'Reconocer productos',
    effort: 'medium',
    schema: obj({ productos: { type: 'array', items: PRODUCT_SCHEMA }, comentario: str }),
    system: `Tu tarea: identificar TODOS los productos de belleza visibles en la foto (puede haber uno o varios).
Para cada uno completá la ficha. Leé con atención las etiquetas para marca, nombre y tono.
- "subcategoria": tipo concreto (ej. base, corrector, sérum, protector solar, shampoo, máscara capilar).
- "tipo": el id que mejor corresponda de esta lista, y que sea de la misma "categoria":
${TYPE_GUIDE}
- "como_se_usa": pasos breves y concretos, cantidad y técnica.
- "contenido_neto": cantidad que figura en el envase con su unidad (ej. "15 ml", "4 g", "2 x 1,5 ml"); "" si no se ve.
- "vence_abierto_meses": el PAO del envase si se ve (ej. 12M → 12); si no, una estimación típica; 0 si no aplica.
- "posible_duplicado_id": si coincide con un producto que ya está en el inventario, poné su id; si no, "".
- Si algo no se puede leer, usá "" y bajá la confianza.
- "comentario": una línea sobre la foto (ej. si conviene sacarla más cerca).`,
    content: [
      await imageBlock(photo),
      { type: 'text', text: `${contextText(profile, products, reactions)}\n\nIdentificá los productos de la foto.` },
    ],
  });
  return res;
}

export async function combinations(product, { profile, products, reactions }) {
  return ask({ feature: 'Combinaciones',
    effort: 'medium',
    system: `Respondé en Markdown breve con estas secciones:
### Combina bien con
### Mejor no combinar con
### Orden de aplicación
Usá SOLO productos del inventario (nombrados como están). Si falta algo clave que potenciaría este producto, sumá una sección "### Le vendría bien sumar" con 1 o 2 tipos de producto (no marcas obligatorias).`,
    content: `${contextText(profile, products, reactions)}\n\nProducto a analizar: ${product.name} (${product.brand || 'sin marca'}), ${product.subcategory || product.category}.\nPara qué sirve: ${product.info?.para_que_sirve || '-'}\nIngredientes clave: ${(product.info?.ingredientes_clave || []).join(', ') || '-'}`,
  });
}

export async function inventoryReview({ profile, products, reactions }) {
  return ask({ feature: 'Diagnóstico del neceser',
    effort: 'medium',
    system: `Hacé un diagnóstico del inventario en Markdown con estas secciones:
### Lo que tenés cubierto
### Duplicados o cosas que sobran
### Lo que falta (priorizado)
### Combinaciones a evitar
### Próximos pasos
Sé concreta y breve: viñetas cortas.`,
    content: `${contextText(profile, products, reactions)}`,
  });
}

export async function routine(typeId, note, { profile, products, reactions }) {
  const type = ROUTINE_TYPES.find(t => t.id === typeId)?.label || typeId;
  return ask({ feature: 'Rutinas',
    effort: 'medium',
    schema: obj({
      titulo: str,
      duracion_minutos: { type: 'integer' },
      pasos: {
        type: 'array',
        items: obj({ producto_id: str, producto: str, instruccion: str, tip: str }),
      },
      consejos: strArr,
      faltantes: strArr,
    }),
    system: `Armá una rutina paso a paso usando SOLO productos del inventario.
- "producto_id": el id exacto del inventario, o "" si el paso no usa producto (ej. lavarse la cara con agua).
- "instruccion": cantidad, técnica y tiempos de espera si hacen falta.
- "tip": un consejo corto o "".
- "faltantes": tipos de producto que mejorarían la rutina y no están en el inventario (vacío si no falta nada).
Respetá incompatibilidades (ej. retinoides con ácidos fuertes) y el momento del día.`,
    content: `${contextText(profile, products, reactions)}\n\nTipo de rutina: ${type}\nPedido extra: ${note || 'ninguno'}`,
  });
}

export async function consult({ text, photo, routineText, history }, { profile, products, reactions }) {
  const content = [];
  if (photo) content.push(await imageBlock(photo));
  content.push({
    type: 'text',
    text: `${contextText(profile, products, reactions)}\n\n` +
      (routineText ? `Rutina sobre la que consulta:\n${routineText}\n\n` : '') +
      (history ? `Consultas anteriores recientes (para contexto):\n${history}\n\n` : '') +
      `Consulta de Pame: ${text}`,
  });
  return ask({ feature: 'Consultas',
    effort: 'medium',
    system: `Pame te pide feedback o consejo (puede mandar foto de su maquillaje, piel o pelo).
Respondé en Markdown breve: qué está bien, qué ajustaría y cómo, priorizando productos que ya tiene.
Si hay foto, mirala con atención y sé específica. Si algo parece un problema de salud de la piel o el cuero cabelludo, sugerí consultar a un profesional.`,
    content,
  });
}

export async function news({ profile, products, focus }) {
  const brands = [...new Set(products.map(p => p.brand).filter(Boolean))].slice(0, 15);
  const today = new Date().toLocaleDateString('es-AR', { year: 'numeric', month: 'long', day: 'numeric' });
  return ask({ feature: 'Novedades',
    model: SEARCH,
    effort: 'medium',
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 4, user_location: { type: 'approximate', country: 'AR' } }],
    system: `Hoy es ${today}. Buscá en la web lanzamientos y novedades RECIENTES (últimos 2-3 meses) de belleza.
Priorizá las marcas que usa Pame y productos disponibles en Argentina.
Respondé en Markdown con una sección "### Marca — Producto" por novedad (máximo 8), cada una con:
- Qué es y para qué sirve
- Cómo se usa
- Cómo encajaría con lo que ya tiene (o si reemplazaría algo)
- Link a la fuente
Al final, "### Vale la pena mirar" con tus 2 recomendaciones principales y por qué.`,
    content: `${profileText(profile)}\n\nMarcas que usa: ${brands.join(', ') || 'todavía no cargó productos'}\n` +
      `Categorías de su inventario: ${[...new Set(products.map(p => p.category))].join(', ') || '-'}\n` +
      `Foco pedido: ${focus || 'general'}`,
  });
}

// ---------- Precio en Argentina (calendario de adviento) ----------
// Paso 1: búsqueda web en texto libre. Paso 2: extracción a JSON sin herramientas
// (las respuestas estructuradas no se combinan con las citas de la búsqueda).
const PRICE_SCHEMA = obj({
  encontrado: { type: 'boolean' },
  cantidad_producto: { type: 'number' },
  unidad_producto: { type: 'string', enum: ['ml', 'g', 'unidades', 'otro'] },
  precio_referencia_ars: { type: 'number' },
  cantidad_referencia: { type: 'number' },
  unidad_referencia: { type: 'string', enum: ['ml', 'g', 'unidades', 'otro'] },
  metodo: { type: 'string', enum: ['mismo_tamaño', 'proporcional', 'estimado'] },
  tienda: str,
  url: str,
  nota: str,
});

export async function priceLookup(product) {
  const i = product.info || {};
  const today = new Date().toLocaleDateString('es-AR', { year: 'numeric', month: 'long', day: 'numeric' });
  const desc = `Producto: ${product.name}\nMarca: ${product.brand || 'desconocida'}\n` +
    `Tono / variante: ${product.shade || '-'}\nTipo: ${product.subcategory || product.category}\n` +
    `Contenido del envase que tiene Pame: ${i.contenido_neto || 'no se ve en la foto'}`;

  const research = await ask({ feature: 'Precios (adviento)',
    model: SEARCH,
    effort: 'low',
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 3, user_location: { type: 'approximate', country: 'AR' } }],
    system: `Hoy es ${today}. Tu única tarea: averiguar el precio ACTUAL en Argentina, en pesos, de UN producto puntual.
- Buscá solo este producto por marca y nombre. No busques calendarios de adviento ni sus contenidos (regla de sorpresa).
- Priorizá tiendas argentinas: tienda oficial de la marca, Sephora Argentina, Farmacity, Pigmento, Perfumerías Rouge, Juleriaque, tiendas oficiales en Mercado Libre.
- Si el tamaño que tiene Pame (mini / travel) se vende, usá ese precio. Si no, buscá el tamaño estándar y anotá su contenido exacto (ml, g o unidades) para hacer la proporción.
- Si no se vende en Argentina, usá el precio de la tienda oficial en otro país y convertilo a pesos con la cotización oficial vigente que encuentres, aclarándolo.
- Si no encontrás el producto exacto, usá uno equivalente de la misma marca y línea como referencia, aclarándolo.
Respondé breve: tienda, URL, precio en ARS, contenido del tamaño de referencia, contenido del producto de Pame y cualquier aclaración.`,
    content: desc,
  });

  return ask({ feature: 'Precios (adviento)',
    model: CHEAP,
    effort: 'low',
    schema: PRICE_SCHEMA,
    system: `Extraé los datos del precio a partir de la investigación. Reglas:
- "cantidad_producto"/"unidad_producto": contenido del envase de Pame (0 y "otro" si no se sabe).
- "precio_referencia_ars": precio en pesos del producto de referencia (número, sin separadores; 0 si no hay).
- "cantidad_referencia"/"unidad_referencia": contenido de ese producto de referencia.
- "metodo": "mismo_tamaño" si el precio corresponde al mismo tamaño que tiene Pame; "proporcional" si es de otro tamaño y ambos contenidos se conocen en la misma unidad; "estimado" en cualquier otro caso.
- "nota": una línea explicando de dónde sale el valor (ej. "Tamaño estándar 50 ml a $45.000 en Sephora; proporción a 15 ml").`,
    content: `${desc}\n\nInvestigación:\n${research}`,
  });
}

// ---------- Ingredientes (INCI) ----------
// Paso 1: búsqueda web de la lista INCI. Paso 2: análisis estructurado con el perfil.
export const ALERT_TYPES = ['fragancia', 'alcohol secante', 'aceites esenciales', 'comedogénico', 'alérgenos', 'fotosensibilizante',
  'irritante potencial', 'retinoides', 'ácidos exfoliantes', 'sulfatos', 'siliconas', 'parabenos', 'filtros químicos', 'hidroquinona'];

const INGREDIENTS_SCHEMA = obj({
  encontrado: { type: 'boolean' },
  coincidencia: { type: 'string', enum: ['exacta', 'similar', 'no_encontrada'] },
  fuente: str,
  url: str,
  inci: strArr,
  puntaje: { type: 'string', enum: ['muy bueno', 'bueno', 'regular', 'con reparos'] },
  resumen: str,
  embarazo: { type: 'string', enum: ['apto', 'precaución', 'evitar', 'sin datos'] },
  embarazo_motivo: str,
  alertas: { type: 'array', items: { type: 'string', enum: ALERT_TYPES } },
  destacados: {
    type: 'array',
    items: obj({
      nombre: str,
      funcion: str,
      valoracion: { type: 'string', enum: ['estrella', 'bueno', 'neutro', 'precaución', 'evitar'] },
      comentario: str,
    }),
  },
  para_vos: str,
  consejos: strArr,
});

export async function ingredientAnalysis(product, { profile, reactions }) {
  const desc = `Producto: ${product.name}\nMarca: ${product.brand || 'desconocida'}\n` +
    `Tono / variante: ${product.shade || '-'}\nTipo: ${product.subcategory || product.category}`;

  const research = await ask({ feature: 'Ingredientes',
    model: SEARCH,
    effort: 'low',
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 3 }],
    system: `Tu única tarea: encontrar la lista COMPLETA de ingredientes (INCI) de UN producto puntual.
- Fuentes recomendadas: INCIDecoder, CosDNA, Skinsort, la web oficial de la marca y tiendas que publiquen la lista (Sephora, Lookfantastic, Farmacity).
- Buscá solo este producto (regla de sorpresa: nada de calendarios de adviento).
- Si hay varias versiones (fórmulas viejas, por país), usá la más reciente y aclaralo.
- Si no encontrás el producto exacto, usá el más parecido de la misma marca y línea, aclarándolo.
Respondé con: fuente, URL, si es el producto exacto o uno similar, y la lista INCI completa tal como figura.`,
    content: desc,
  });

  return ask({ feature: 'Ingredientes',
    effort: 'medium',
    schema: INGREDIENTS_SCHEMA,
    system: `Analizá los ingredientes del producto a partir de la lista INCI encontrada, como lo haría un cosmetólogo.
- "inci": la lista completa en orden (vacía si no se encontró).
- "destacados": los ingredientes que importan (activos, los que aportan beneficio y los que generan reparos), máximo 12, en orden de relevancia. "comentario": una línea concreta.
- "embarazo": "evitar" si contiene retinoides, hidroquinona, ácido salicílico en concentración alta (peeling) u otros no recomendados; "precaución" si hay dudas razonables (aceites esenciales concentrados, algunos filtros químicos); "apto" si no hay nada relevante; "sin datos" si no hay lista. Explicá en "embarazo_motivo".
- "alertas": solo las que realmente aplican.
- "para_vos": cruzá con el perfil de Pame (tipo de piel, sensibilidad, embarazo/lactancia, alergias, pelo) en 1 o 2 oraciones.
- "consejos": cómo usarlo mejor o qué cuidar (ej. "usalo de noche y protector solar al día siguiente"). Máximo 4.
- Si la coincidencia es "similar", tenelo en cuenta y no seas tajante.`,
    content: `${profileText(profile)}${reactions ? `\n\n${reactions}` : ''}\n\n${desc}\n\nInvestigación:\n${research}`,
  });
}

export async function testKey() {
  return ask({ feature: 'Prueba de la key', model: CHEAP, effort: 'low', maxTokens: 200, content: 'Respondé solo: "¡Lista!"' });
}

// ---------- Foto oficial del producto ----------
// Paso 1: búsqueda + lectura de la página para obtener la URL de la imagen (og:image o la del producto).
// Paso 2: extracción a JSON. La app después verifica que la imagen cargue.
const IMAGE_SCHEMA = obj({
  encontrado: { type: 'boolean' },
  imagenes: strArr,
  pagina: str,
  fuente: str,
  coincidencia: { type: 'string', enum: ['exacta', 'similar', 'no_encontrada'] },
});

export async function productImage(product) {
  const desc = `Producto: ${product.name}\nMarca: ${product.brand || 'desconocida'}\nTono / variante: ${product.shade || '-'}`;
  const research = await ask({ feature: 'Foto oficial',
    model: SEARCH,
    effort: 'low',
    tools: [
      { type: 'web_search_20260209', name: 'web_search', max_uses: 2 },
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 2, max_content_tokens: 8000 },
    ],
    system: `Tu única tarea: conseguir la URL DIRECTA de la foto oficial (packshot sobre fondo claro) de UN producto puntual.
- Buscá la página del producto en la web oficial de la marca o en una tienda grande (Sephora, Lookfantastic, Farmacity, Ulta, Boots, Notino) y leela con web_fetch.
- La URL tiene que ser de la imagen en sí (.jpg, .jpeg, .png, .webp o una URL de CDN de imágenes), copiada textual de la página: og:image, la imagen principal del producto o la de la galería. Nunca la inventes ni la armes vos.
- Buscá solo este producto (regla de sorpresa: nada de calendarios de adviento).
Respondé con: página leída, fuente, si es el producto exacto o uno similar, y hasta 3 URLs de imagen en orden de preferencia.`,
    content: desc,
  });
  return ask({ feature: 'Foto oficial',
    model: CHEAP,
    effort: 'low',
    schema: IMAGE_SCHEMA,
    system: 'Extraé los datos. "imagenes": solo URLs de imagen que aparezcan textuales en la investigación, empezando por https://; vacía si no hay ninguna.',
    content: `${desc}\n\nInvestigación:\n${research}`,
  });
}

// ---------- ¿Me lo compro? ----------
// Una sola llamada con las fotos (frente y, si hay, la etiqueta de ingredientes), sin búsqueda web.
// La lista completa de ingredientes se busca aparte solo si Pame la pide.
const BUY_SCHEMA = obj({
  identificado: { type: 'boolean' },
  producto: PRODUCT_SCHEMA,
  veredicto: { type: 'string', enum: ['te conviene', 'pensalo', 'ya tenés algo así', 'mejor no'] },
  resumen: str,
  parecidos: { type: 'array', items: obj({ id: str, motivo: str }) },
  combina_con: strArr,
  cuidado_con: strArr,
  inci_visible: strArr,
  embarazo: { type: 'string', enum: ['apto', 'precaución', 'evitar', 'sin datos'] },
  embarazo_motivo: str,
  alertas: { type: 'array', items: { type: 'string', enum: ALERT_TYPES } },
  precio_comentario: str,
  consejos: strArr,
});

export async function buyCheck(photos, { price, note }, { profile, products, reactions }) {
  const content = [];
  for (const ph of photos) content.push(await imageBlock(ph));
  content.push({
    type: 'text',
    text: `${contextText(profile, products, reactions)}\n\n` +
      'Pame está en una tienda mirando este producto y quiere saber si le conviene comprarlo.' +
      (price ? `\nPrecio que ve: ${price} pesos` : '') + (note ? `\nLo que comenta: ${note}` : ''),
  });
  return ask({
    feature: '¿Me lo compro?',
    effort: 'medium',
    schema: BUY_SCHEMA,
    system: `Ayudala a decidir una compra, como una amiga que sabe: honesta y concreta.
- "producto": la ficha del producto de las fotos (mismas reglas que al cargar un producto). "tipo" debe ser uno de estos ids, de la misma "categoria":
${TYPE_GUIDE}
- "veredicto": "te conviene" si suma algo que no tiene y le va a su perfil; "pensalo" si tiene pros y contras; "ya tenés algo así" si duplica lo que tiene; "mejor no" si no le va (piel, embarazo, ingredientes que le cayeron mal).
- "resumen": 2 o 3 oraciones con el porqué.
- "parecidos": productos del inventario que cumplen la misma función (id exacto y en qué se parecen). Vacío si no hay.
- "combina_con" y "cuidado_con": nombres de productos del inventario.
- "inci_visible": la lista de ingredientes SOLO si se lee en alguna foto, tal cual; vacía si no se ve. No la inventes.
- "embarazo" y "alertas": con lo que se ve en la etiqueta o lo que se sabe con seguridad del producto; "sin datos" si no se puede saber.
- Si registró reacciones o hay ingredientes sospechosos, revisá si este producto los tiene y decilo.
- "precio_comentario": solo si dio un precio: si parece razonable para lo que es (sin buscar en la web); "" si no.
- "consejos": cómo sacarle provecho o qué revisar antes de comprar. Máximo 3.
- Si no se reconoce el producto, "identificado": false y pedí una foto mejor en "resumen".`,
    content,
  });
}
