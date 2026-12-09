// Diario de reacciones: cómo le cayó cada producto y qué ingrediente se repite en los que le cayeron mal.
// Todo se calcula en el celular, sin gastar API.

export const REACTIONS = [
  { id: 'encanto', label: 'Me encantó', emoji: '😍', tone: 'good' },
  { id: 'bien', label: 'Bien', emoji: '🙂', tone: 'good' },
  { id: 'nada', label: 'Sin cambios', emoji: '😐', tone: 'neutral' },
  { id: 'reseco', label: 'Me resecó', emoji: '🏜️', tone: 'meh' },
  { id: 'engraso', label: 'Me engrasó', emoji: '💧', tone: 'meh' },
  { id: 'brotes', label: 'Me brotó', emoji: '🔴', tone: 'bad' },
  { id: 'irrito', label: 'Me irritó o ardió', emoji: '🔥', tone: 'bad' },
  { id: 'alergia', label: 'Picazón o alergia', emoji: '🤧', tone: 'bad' },
];
export const reactionInfo = id => REACTIONS.find(r => r.id === id);

// Cómo le cayó en general: 'bad' si alguna vez le cayó mal; 'good' si hay buenas o neutras.
export function verdict(p) {
  const tones = (p.reactions || []).map(r => reactionInfo(r.kind)?.tone);
  if (tones.includes('bad')) return 'bad';
  if (tones.includes('good') || tones.includes('neutral')) return 'good';
  if (tones.includes('meh')) return 'meh';
  return null;
}

// Nombres INCI comparables: sin acentos, sin paréntesis, primer nombre de "Aqua/Water/Eau".
const ALIASES = { water: 'aqua', eau: 'aqua', fragrance: 'parfum', perfume: 'parfum', 'parfum fragrance': 'parfum' };
const IGNORE = new Set(['aqua']);
export function inciKey(name) {
  let k = String(name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)/g, ' ').split('/')[0].replace(/[*•.]+/g, ' ').replace(/\s+/g, ' ').trim();
  k = ALIASES[k] || k;
  return k.length > 1 ? k : '';
}
const inciOf = p => p.ingredients?.encontrado ? (p.ingredients.inci || []) : [];

// Ingredientes que aparecen en 2 o más productos que le cayeron mal y en ninguno que tolera.
export function analyzeReactions(products) {
  const bad = products.filter(p => verdict(p) === 'bad');
  const good = products.filter(p => verdict(p) === 'good');
  const badWithInci = bad.filter(p => inciOf(p).length);
  const goodKeys = new Set(good.flatMap(p => inciOf(p).map(inciKey)));
  const counts = new Map();
  for (const p of badWithInci) {
    for (const name of new Set(inciOf(p))) {
      const key = inciKey(name);
      if (!key || IGNORE.has(key)) continue;
      const c = counts.get(key) || { key, name, products: new Set() };
      c.products.add(p.id);
      counts.set(key, c);
    }
  }
  const suspects = [...counts.values()]
    .filter(c => c.products.size >= 2 && !goodKeys.has(c.key))
    .map(c => ({ key: c.key, name: c.name.replace(/\s*\(.*?\)\s*/g, ' ').trim(), count: c.products.size, of: badWithInci.length }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 8);
  // Alertas del análisis (fragancia, alcohol, etc.) que se repiten en lo que le cayó mal.
  const alertCount = {};
  bad.forEach(p => (p.ingredients?.alertas || []).forEach(a => { alertCount[a] = (alertCount[a] || 0) + 1; }));
  const sharedAlerts = Object.entries(alertCount).filter(([, n]) => n >= 2 || bad.length === 1)
    .sort((a, b) => b[1] - a[1]).map(([a, n]) => ({ alert: a, count: n }));
  return {
    bad, good, badWithInci, suspects, sharedAlerts,
    missingInci: [...bad, ...good].filter(p => !p.ingredients),
  };
}

// Sospechosos que tiene una lista INCI (de un producto o de una etiqueta).
export function suspectsIn(inci, suspects) {
  const keys = new Set((inci || []).map(inciKey));
  return suspects.filter(s => keys.has(s.key));
}

// Resumen para darle contexto a la IA.
export function reactionsText(products, analysis = analyzeReactions(products)) {
  const withR = products.filter(p => p.reactions?.length);
  if (!withR.length) return '';
  const lines = withR.slice(0, 30).map(p => {
    const rs = p.reactions.slice(-3).map(r => reactionInfo(r.kind)?.label.toLowerCase() + (r.note ? ` ("${r.note}")` : '')).join(', ');
    return `- ${p.name} (${p.brand || 'sin marca'}): ${rs}`;
  });
  const sus = analysis.suspects.length
    ? `\nIngredientes sospechosos (están en varios productos que le cayeron mal y en ninguno que tolera): ${analysis.suspects.map(s => `${s.name} (${s.count} de ${s.of})`).join(', ')}.`
    : '';
  const al = analysis.sharedAlerts.length ? `\nAlertas que se repiten en lo que le cayó mal: ${analysis.sharedAlerts.map(a => a.alert).join(', ')}.` : '';
  return `Reacciones que registró Pame:\n${lines.join('\n')}${sus}${al}`;
}
