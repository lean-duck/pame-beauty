// Llamadas a Claude directo desde el celular (uso personal, la API key queda guardada en el dispositivo).
import Anthropic from 'https://esm.sh/@anthropic-ai/sdk@1.14.0';
import { getKV } from './db.js';

const MODEL = 'claude-opus-5-5';

const BASE_SYSTEM = `Sos la asesora personal de belleza de Pame: maquillaje, cuidado de la piel y cuidado del pelo.
Hablás en español rioplatense, cálida y directa, sin vueltas ni relleno.
Das consejos prácticos y seguros: si algo puede irritar, mezclarse mal o requiere consultar a un dermatólogo, lo decís con claridad.
No inventás datos de productos: si no estás segura de algo (ingredientes exactos, tono), lo aclarás.`;

export class AIError extends Error {}

async function client() {
  const apiKey = await getKV('apiKey');
  if (!apiKey) throw new AIError('Falta configurar la API key en Ajustes.');
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

// Llamada genérica. Si hay schema devuelve el objeto JSON; si no, el texto.
async function ask({ system = '', content, schema, tools, effort = 'medium', maxTokens = 16000 }) {
  const c = await client();
  const messages = [{ role: 'user', content }];
  const params = {
    model: MODEL,
    max_tokens: maxTokens,
    system: BASE_SYSTEM + (system ? '\n\n' + system : ''),
    messages,
    output_config: { effort, ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    ...(tools ? { tools } : {}),
  };

  let response;
  try {
    for (let i = 0; i < 5; i++) {
      response = await c.beta.messages.create(params);
      // Las búsquedas web largas pueden pausar el turno: se reenvía para que continúe.
      if (response.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: response.content });
    }
  } catch (err) {
    throw new AIError(friendlyError(err));
  }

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
  if (err instanceof Anthropic.RateLimitError) return 'Demasiadas consultas seguidas. Esperá un minuto y probá de nuevo.';
  if (err instanceof Anthropic.BadRequestError) {
    const msg = err.message || '';
    if (/credit|billing/i.test(msg)) return 'La cuenta de la API no tiene saldo. Cargá crédito en console.anthropic.com.';
    return 'La consulta no se pudo procesar: ' + msg;
  }
  if (err instanceof Anthropic.APIConnectionError) return 'Sin conexión. Revisá internet y probá de nuevo.';
  if (err instanceof Anthropic.APIError) return 'Error del servicio (' + (err.status ?? '?') + '). Probá en un rato.';
  return err?.message || 'Error inesperado.';
}

// ---------- Contexto compartido ----------
export function profileText(profile) {
  if (!profile) return 'Perfil: sin cargar.';
  const p = profile;
  return [
    'Perfil de Pame:',
    p.skinType && `- Tipo de piel: ${p.skinType}`,
    p.skinTone && `- Tono de piel / subtono: ${p.skinTone}`,
    p.skinConcerns && `- Preocupaciones de piel: ${p.skinConcerns}`,
    p.hairType && `- Tipo de pelo: ${p.hairType}`,
    p.hairConcerns && `- Preocupaciones de pelo: ${p.hairConcerns}`,
    p.style && `- Estilo y preferencias: ${p.style}`,
    p.avoid && `- Alergias o cosas a evitar: ${p.avoid}`,
  ].filter(Boolean).join('\n');
}

export function inventoryText(products) {
  if (!products.length) return 'Inventario: vacío.';
  return 'Inventario actual (id | producto | marca | categoría | tipo | estado):\n' +
    products.map(p => `${p.id} | ${p.name} | ${p.brand || '-'} | ${p.category} | ${p.subcategory || '-'} | ${p.status || 'en uso'}`).join('\n');
}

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
  tono_o_variante: str,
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
export async function analyzePhoto(photo, { profile, products }) {
  const res = await ask({
    effort: 'medium',
    schema: obj({ productos: { type: 'array', items: PRODUCT_SCHEMA }, comentario: str }),
    system: `Tu tarea: identificar TODOS los productos de belleza visibles en la foto (puede haber uno o varios).
Para cada uno completá la ficha. Leé con atención las etiquetas para marca, nombre y tono.
- "subcategoria": tipo concreto (ej. base, corrector, sérum, protector solar, shampoo, máscara capilar).
- "como_se_usa": pasos breves y concretos, cantidad y técnica.
- "vence_abierto_meses": el PAO del envase si se ve (ej. 12M → 12); si no, una estimación típica; 0 si no aplica.
- "posible_duplicado_id": si coincide con un producto que ya está en el inventario, poné su id; si no, "".
- Si algo no se puede leer, usá "" y bajá la confianza.
- "comentario": una línea sobre la foto (ej. si conviene sacarla más cerca).`,
    content: [
      await imageBlock(photo),
      { type: 'text', text: `${profileText(profile)}\n\n${inventoryText(products)}\n\nIdentificá los productos de la foto.` },
    ],
  });
  return res;
}

export async function combinations(product, { profile, products }) {
  return ask({
    effort: 'medium',
    system: `Respondé en Markdown breve con estas secciones:
### Combina bien con
### Mejor no combinar con
### Orden de aplicación
Usá SOLO productos del inventario (nombrados como están). Si falta algo clave que potenciaría este producto, sumá una sección "### Le vendría bien sumar" con 1 o 2 tipos de producto (no marcas obligatorias).`,
    content: `${profileText(profile)}\n\n${inventoryText(products)}\n\nProducto a analizar: ${product.name} (${product.brand || 'sin marca'}), ${product.subcategory || product.category}.\nPara qué sirve: ${product.info?.para_que_sirve || '-'}\nIngredientes clave: ${(product.info?.ingredientes_clave || []).join(', ') || '-'}`,
  });
}

export async function inventoryReview({ profile, products }) {
  return ask({
    effort: 'medium',
    system: `Hacé un diagnóstico del inventario en Markdown con estas secciones:
### Lo que tenés cubierto
### Duplicados o cosas que sobran
### Lo que falta (priorizado)
### Combinaciones a evitar
### Próximos pasos
Sé concreta y breve: viñetas cortas.`,
    content: `${profileText(profile)}\n\n${inventoryText(products)}`,
  });
}

export const ROUTINE_TYPES = [
  { id: 'piel-manana', label: 'Piel · mañana' },
  { id: 'piel-noche', label: 'Piel · noche' },
  { id: 'make-dia', label: 'Maquillaje de día' },
  { id: 'make-noche', label: 'Maquillaje de noche / evento' },
  { id: 'make-rapido', label: 'Maquillaje express (5 min)' },
  { id: 'pelo-lavado', label: 'Pelo · día de lavado' },
  { id: 'pelo-peinado', label: 'Pelo · peinado / styling' },
  { id: 'semanal', label: 'Cuidados semanales' },
];

export async function routine(typeId, note, { profile, products }) {
  const type = ROUTINE_TYPES.find(t => t.id === typeId)?.label || typeId;
  return ask({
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
    content: `${profileText(profile)}\n\n${inventoryText(products)}\n\nTipo de rutina: ${type}\nPedido extra: ${note || 'ninguno'}`,
  });
}

export async function consult({ text, photo, routineText, history }, { profile, products }) {
  const content = [];
  if (photo) content.push(await imageBlock(photo));
  content.push({
    type: 'text',
    text: `${profileText(profile)}\n\n${inventoryText(products)}\n\n` +
      (routineText ? `Rutina sobre la que consulta:\n${routineText}\n\n` : '') +
      (history ? `Consultas anteriores recientes (para contexto):\n${history}\n\n` : '') +
      `Consulta de Pame: ${text}`,
  });
  return ask({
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
  return ask({
    effort: 'medium',
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 6, user_location: { type: 'approximate', country: 'AR' } }],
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

export async function testKey() {
  return ask({ effort: 'low', maxTokens: 200, content: 'Respondé solo: "¡Lista!"' });
}
