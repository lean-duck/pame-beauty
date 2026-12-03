// Campos del perfil, con opciones para elegir y una guía de "cómo saberlo".
// type: 'single' (una opción) | 'multi' (varias + texto libre) | 'text'
export const PROFILE_SECTIONS = [
  {
    title: 'Sobre vos', icon: 'heart',
    fields: [
      {
        id: 'sex', label: 'Sexo', type: 'single',
        options: ['Femenino', 'Masculino'],
        help: `<p>Se usa para adaptar las recomendaciones a las diferencias de la piel y el pelo:</p>
          <ul>
            <li><strong>Piel masculina:</strong> suele ser más gruesa y más grasa (más sebo y poros más visibles), y el afeitado la irrita y sensibiliza; conviene sumar productos calmantes y post-afeitado.</li>
            <li><strong>Piel femenina:</strong> suele ser más fina y cambia con el ciclo hormonal (brotes, sensibilidad), el embarazo y la menopausia.</li>
          </ul>
          <p>Son tendencias generales: el tipo de piel que marques abajo pesa más que esto.</p>`,
      },
      {
        id: 'pregnancy', label: 'Embarazo o lactancia', type: 'single',
        options: ['No', 'Buscando embarazo', 'Embarazada', 'Lactancia'],
        help: `<p>Algunos ingredientes no se recomiendan en estas etapas, por ejemplo los <strong>retinoides</strong> (retinol, retinal, tretinoína, adapaleno), la <strong>hidroquinona</strong> y dosis altas de <strong>ácido salicílico</strong>. Si marcás algo distinto de "No", el análisis de ingredientes te avisa qué productos conviene dejar en pausa.</p>
          <p>Ante cualquier duda, consultá con tu médico o dermatólogo.</p>`,
      },
    ],
  },
  {
    title: 'Piel', icon: 'face',
    fields: [
      {
        id: 'skinType', label: 'Tipo de piel', type: 'single',
        options: ['Normal', 'Seca', 'Grasa', 'Mixta'],
        help: `
          <p><strong>Prueba del lavado (la más confiable):</strong> lavate la cara con un limpiador suave, secá sin frotar y <em>no te pongas nada</em>. Esperá 1 hora y mirate con luz natural:</p>
          <ul>
            <li><strong>Seca:</strong> tirante, opaca, a veces se descama o pica.</li>
            <li><strong>Grasa:</strong> brilla en toda la cara (frente, nariz, mejillas y mentón).</li>
            <li><strong>Mixta:</strong> brilla solo en la zona T (frente, nariz y mentón) y las mejillas están normales o secas.</li>
            <li><strong>Normal:</strong> cómoda, sin brillo marcado ni tirantez.</li>
          </ul>
          <p>Tip: apoyá un papel de seda en distintas zonas; si queda marca de grasa, esa zona es grasa.</p>`,
      },
      {
        id: 'skinSensitive', label: '¿Es sensible?', type: 'single',
        options: ['No', 'Un poco', 'Sí, mucho'],
        help: `<p>Es <strong>sensible</strong> si con frecuencia se pone roja, arde, pica o le salen granitos al probar productos nuevos, con el frío, el sol o el agua caliente. Puede ser sensible y a la vez grasa, seca o mixta.</p>`,
      },
      {
        id: 'skinTone', label: 'Tono de piel', type: 'single',
        options: ['Muy clara', 'Clara', 'Media', 'Trigueña', 'Morena', 'Oscura'],
        help: `<p>Es qué tan clara u oscura es la piel. Mirala <strong>a la luz del día, sin maquillaje</strong>, en la mandíbula o el cuello (la cara a veces está más roja o bronceada). Sirve para elegir el tono de base y corrector.</p>`,
      },
      {
        id: 'undertone', label: 'Subtono', type: 'single',
        options: ['Frío', 'Cálido', 'Neutro', 'Oliva'],
        help: `
          <p>Es el "color de fondo" de la piel, distinto del tono. Hacé estas pruebas con luz natural:</p>
          <ul>
            <li><strong>Venas de la muñeca:</strong> azules o violetas → <strong>frío</strong>; verdosas → <strong>cálido</strong>; no te decidís → <strong>neutro</strong>.</li>
            <li><strong>Joyas:</strong> te favorece más la plata → frío; el dorado → cálido; ambas → neutro.</li>
            <li><strong>Blanco puro vs. blanco crudo:</strong> te queda mejor el blanco puro → frío; el crudo/marfil → cálido.</li>
            <li><strong>Sol:</strong> te quemás fácil y te ponés rosada → frío; te bronceás fácil → cálido.</li>
            <li><strong>Oliva:</strong> la piel tiene un matiz verdoso o grisáceo y las bases rosadas o amarillas te quedan "raras".</li>
          </ul>
          <p>En las bases suele indicarse con letras: <strong>C</strong>/P (cool/pink) = frío, <strong>W</strong>/Y (warm/yellow) = cálido, <strong>N</strong> = neutro.</p>`,
      },
      {
        id: 'skinConcerns', label: 'Qué te gustaría mejorar', type: 'multi',
        options: ['Acné / brotes', 'Puntos negros', 'Poros dilatados', 'Brillo', 'Manchas', 'Rojeces', 'Líneas / arrugas', 'Ojeras', 'Deshidratación', 'Textura irregular'],
        help: `<p>Elegí todo lo que te preocupe, aunque sea poco. <strong>Deshidratación</strong> no es lo mismo que piel seca: es falta de agua (la piel se ve opaca o con líneas finitas que desaparecen al hidratar) y le pasa a cualquier tipo de piel, incluso grasa.</p>`,
      },
    ],
  },
  {
    title: 'Pelo', icon: 'hair',
    fields: [
      {
        id: 'hairType', label: 'Forma del pelo', type: 'single',
        options: ['Lacio', 'Ondulado', 'Rizado', 'Afro / crespo'],
        help: `
          <p>Lavalo y dejalo <strong>secar al aire sin productos ni peinar</strong>. Después mirá la forma:</p>
          <ul>
            <li><strong>Lacio (tipo 1):</strong> cae recto, sin curvas.</li>
            <li><strong>Ondulado (tipo 2):</strong> forma "S" suaves, sobre todo de la mitad para abajo.</li>
            <li><strong>Rizado (tipo 3):</strong> bucles definidos, como resortes.</li>
            <li><strong>Afro / crespo (tipo 4):</strong> rizos muy cerrados, en zigzag, con mucho volumen.</li>
          </ul>
          <p>Es común tener mezcla (por ejemplo, ondulado arriba y rizado en la nuca): elegí la que más se repite.</p>`,
      },
      {
        id: 'hairThickness', label: 'Grosor de cada pelo', type: 'single',
        options: ['Fino', 'Medio', 'Grueso'],
        help: `<p>Sacá un pelo y compáralo con un hilo de coser: <strong>más finito que el hilo</strong> → fino; <strong>parecido</strong> → medio; <strong>más grueso</strong> → grueso. Otra forma: frotalo entre los dedos; si casi no lo sentís, es fino.</p>`,
      },
      {
        id: 'hairPorosity', label: 'Porosidad', type: 'single',
        options: ['Baja', 'Media', 'Alta', 'No sé'],
        help: `
          <p>Indica cuánto absorbe y retiene la humedad. <strong>Prueba del vaso:</strong> con el pelo limpio y sin productos, poné un pelo en un vaso con agua y esperá 3-5 minutos:</p>
          <ul>
            <li><strong>Flota arriba:</strong> porosidad baja (los productos "quedan encima", tarda en mojarse y en secarse).</li>
            <li><strong>Queda en el medio:</strong> porosidad media (lo ideal).</li>
            <li><strong>Se hunde rápido:</strong> porosidad alta (absorbe todo pero se reseca rápido; típico en pelo teñido o decolorado).</li>
          </ul>`,
      },
      {
        id: 'scalp', label: 'Cuero cabelludo', type: 'single',
        options: ['Normal', 'Graso', 'Seco', 'Sensible'],
        help: `<p><strong>Graso:</strong> la raíz se ve sucia o pegada al día siguiente de lavar. <strong>Seco:</strong> tirante, pica o tiene escamitas finas. <strong>Sensible:</strong> se irrita o arde con algunos shampoos. <strong>Normal:</strong> aguanta 2-3 días sin molestias.</p>`,
      },
      {
        id: 'hairChemical', label: 'Procesos químicos', type: 'multi',
        options: ['Natural', 'Teñido', 'Decolorado / mechas', 'Alisado / keratina', 'Permanente'],
        help: `<p>Marcá lo que te hiciste en el último año. Cambia mucho qué productos conviene usar (por ejemplo, el pelo decolorado necesita más hidratación y matizador).</p>`,
      },
      {
        id: 'hairConcerns', label: 'Qué te gustaría mejorar', type: 'multi',
        options: ['Frizz', 'Puntas abiertas', 'Sequedad', 'Grasa en la raíz', 'Caspa', 'Caída', 'Quiebre', 'Falta de volumen', 'Rulos sin definición', 'Color apagado'],
        help: `<p>Elegí todo lo que aplique. Si la <strong>caída</strong> es mucha o de golpe, conviene consultar a un dermatólogo además de cambiar productos.</p>`,
      },
    ],
  },
  {
    title: 'Estilo y cuidados', icon: 'sparkle',
    fields: [
      {
        id: 'style', label: 'Estilo de maquillaje', type: 'multi',
        options: ['Natural / glowy', 'Mate', 'Glam', 'Rápido (5 min)', 'Colores llamativos', 'Casi nunca me maquillo'],
        help: `<p>Cómo te gusta verte en el día a día. Sumá en el texto lo que te encanta o detestás (ej. "no me gustan los labiales oscuros").</p>`,
      },
      {
        id: 'avoid', label: 'Alergias o cosas a evitar', type: 'text',
        placeholder: 'Ej: perfume en la cara, alcohol, retinol, embarazo o lactancia',
        help: `<p>Anotá alergias, ingredientes que te irritaron (fragancia, alcohol, aceites esenciales) o si estás <strong>embarazada o en lactancia</strong>: hay ingredientes (como los retinoides) que conviene evitar.</p>`,
      },
    ],
  },
];

export const ALL_FIELDS = PROFILE_SECTIONS.flatMap(s => s.fields);

// Compatibilidad con el perfil anterior (texto libre).
export function normalizeProfile(p = {}) {
  const out = { ...p };
  for (const f of ALL_FIELDS) {
    if (f.type === 'multi' && typeof out[f.id] === 'string') {
      const parts = out[f.id].split(',').map(s => s.trim()).filter(Boolean);
      out[f.id] = parts.filter(x => f.options.includes(x));
      const extra = parts.filter(x => !f.options.includes(x)).join(', ');
      if (extra && !out[f.id + 'Extra']) out[f.id + 'Extra'] = extra;
    }
  }
  return out;
}

export function profileText(profile) {
  const p = normalizeProfile(profile || {});
  const lines = [];
  for (const s of PROFILE_SECTIONS) {
    for (const f of s.fields) {
      let v = p[f.id];
      if (Array.isArray(v)) v = v.join(', ');
      const extra = p[f.id + 'Extra'];
      const val = [v, extra].filter(Boolean).join(', ');
      if (val && val !== 'No sé') lines.push(`- ${s.title} · ${f.label}: ${val}`);
    }
  }
  return lines.length ? 'Perfil de Pame:\n' + lines.join('\n') : 'Perfil: sin cargar.';
}

export function profileCompletion(profile) {
  const p = normalizeProfile(profile || {});
  const filled = ALL_FIELDS.filter(f => {
    const v = p[f.id];
    return Array.isArray(v) ? v.length : Boolean(v);
  }).length;
  return { filled, total: ALL_FIELDS.length };
}
