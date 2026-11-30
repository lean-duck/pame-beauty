// Tipos de producto por categoría, en el orden en que se aplican (así el inventario se lee como una rutina).
// Cada tipo: [id, etiqueta, palabras clave para reconocerlo, prioridad de coincidencia (menor = se evalúa antes)]
export const TAXONOMY = {
  piel: {
    label: 'Cuidado de la piel', color: 'teal',
    types: [
      ['piel-limpieza', 'Limpieza y desmaquillado', ['limpia', 'desmaquill', 'micelar', 'jabón', 'jabon', 'cleanser', 'espuma limpiadora', 'bálsamo limpiador', 'balsamo limpiador'], 3],
      ['piel-exfoliante', 'Exfoliantes y peelings', ['exfolia', 'peeling', 'aha', 'bha', 'glicólico', 'glicolico', 'salicílico', 'salicilico', 'láctico', 'lactico', 'scrub'], 4],
      ['piel-tonico', 'Tónicos y esencias', ['tónico', 'tonico', 'esencia', 'toner', 'bruma', 'agua termal'], 5],
      ['piel-serum', 'Sérums y tratamientos', ['sérum', 'serum', 'ampolla', 'tratamiento', 'retinol', 'retinoide', 'vitamina c', 'niacinamida', 'hialur', 'spot'], 6],
      ['piel-ojos', 'Contorno de ojos', ['contorno de ojos', 'contorno ojos', 'eye cream', 'ojeras'], 1],
      ['piel-hidratante', 'Hidratantes', ['hidrat', 'crema', 'emulsión', 'emulsion', 'loción', 'locion', 'moistur', 'gel'], 8],
      ['piel-solar', 'Protección solar', ['solar', 'fps', 'spf', 'protector', 'sunscreen'], 0],
      ['piel-mascarilla', 'Mascarillas', ['mascarilla', 'máscara facial', 'mascara facial', 'mask', 'parche'], 2],
      ['piel-labios', 'Cuidado de labios', ['labial', 'labios', 'lip'], 1],
      ['piel-otros', 'Otros de piel', [], 99],
    ],
  },
  maquillaje: {
    label: 'Maquillaje', color: 'rose',
    types: [
      ['make-prebase', 'Prebases', ['prebase', 'primer'], 1],
      ['make-base', 'Bases', ['base', 'bb cream', 'cc cream', 'skin tint', 'tinte', 'cushion'], 6],
      ['make-corrector', 'Correctores', ['corrector', 'concealer'], 2],
      ['make-polvo', 'Polvos', ['polvo', 'powder'], 5],
      ['make-mejillas', 'Rubor, bronceador e iluminador', ['rubor', 'blush', 'bronce', 'contour', 'contorno', 'iluminador', 'highlight'], 4],
      ['make-cejas', 'Cejas', ['ceja', 'brow'], 0],
      ['make-ojos', 'Ojos', ['sombra', 'delineador de ojos', 'eyeliner', 'pestaña', 'rímel', 'rimel', 'máscara', 'mascara', 'paleta', 'ojos'], 2],
      ['make-labios', 'Labios', ['labial', 'gloss', 'lip', 'labios', 'tinta'], 1],
      ['make-fijador', 'Fijadores', ['fijador', 'setting', 'spray'], 3],
      ['make-otros', 'Otros de maquillaje', [], 99],
    ],
  },
  pelo: {
    label: 'Cuidado del pelo', color: 'amber',
    types: [
      ['pelo-shampoo', 'Shampoo', ['shampoo', 'champú', 'champu'], 0],
      ['pelo-acond', 'Acondicionador', ['acondicionador', 'conditioner', 'enjuague'], 1],
      ['pelo-mascara', 'Máscaras y tratamientos', ['máscara', 'mascara', 'mascarilla', 'tratamiento', 'ampolla', 'baño de crema', 'bano de crema'], 3],
      ['pelo-leavein', 'Sin enjuague y cremas de peinar', ['sin enjuague', 'leave', 'peinar', 'leave-in'], 2],
      ['pelo-aceite', 'Aceites y sérums', ['aceite', 'sérum', 'serum', 'oil'], 4],
      ['pelo-termico', 'Protector térmico', ['térmico', 'termico', 'calor', 'heat'], 0],
      ['pelo-styling', 'Peinado y fijación', ['gel', 'mousse', 'spray', 'laca', 'cera', 'pomada', 'textur', 'espuma'], 5],
      ['pelo-color', 'Color y matizadores', ['tintura', 'color', 'matiz', 'decolor'], 1],
      ['pelo-otros', 'Otros de pelo', [], 99],
    ],
  },
  cuerpo: { label: 'Cuerpo', color: 'violet', types: [['cuerpo', 'Cuerpo', [], 0]] },
  'uñas': { label: 'Uñas', color: 'violet', types: [['unas', 'Uñas', [], 0]] },
  perfume: { label: 'Perfumes', color: 'violet', types: [['perfume', 'Perfumes', [], 0]] },
  herramienta: { label: 'Herramientas', color: 'slate', types: [['herramienta', 'Pinceles, esponjas y herramientas', [], 0]] },
  otro: { label: 'Otros', color: 'slate', types: [['otro', 'Otros', [], 0]] },
};

export const CATEGORY_ORDER = ['piel', 'maquillaje', 'pelo', 'cuerpo', 'uñas', 'perfume', 'herramienta', 'otro'];

export const ALL_TYPE_IDS = CATEGORY_ORDER.flatMap(c => TAXONOMY[c].types.map(t => t[0]));

const TYPE_INDEX = {};
for (const c of CATEGORY_ORDER) {
  TAXONOMY[c].types.forEach(([id, label], i) => { TYPE_INDEX[id] = { id, label, category: c, order: i }; });
}

export const typeInfo = id => TYPE_INDEX[id] || null;
export const categoryOf = p => (TAXONOMY[p.category] ? p.category : 'otro');

// Tipo del producto: el que eligió la IA o la usuaria; si no hay, se deduce por palabras clave.
export function typeOf(p) {
  const cat = categoryOf(p);
  if (p.type && TYPE_INDEX[p.type]?.category === cat) return p.type;
  const types = TAXONOMY[cat].types;
  if (types.length === 1) return types[0][0];
  const text = `${p.subcategory || ''} ${p.name || ''}`.toLowerCase();
  const byPriority = [...types].sort((a, b) => a[3] - b[3]);
  for (const [id, , words] of byPriority) {
    if (words.some(w => text.includes(w))) return id;
  }
  return types[types.length - 1][0];
}
