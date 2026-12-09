# Pame Beauty

PWA personal de maquillaje, piel y pelo. Los datos se guardan solo en el celular (IndexedDB) y la IA se usa llamando a la API de Claude directo desde el teléfono. No hay backend ni base de datos externa.

## Funciones

- **Inventario:** se saca una foto (de uno o varios productos), Claude los reconoce y se arma la ficha de cada uno: para qué sirve, cómo se usa, ingredientes, momento de uso, precauciones y cuánto dura abierto.
- **Combinaciones:** por producto, con qué combina, con qué no y en qué orden se aplica. También hay un diagnóstico de todo el inventario.
- **Rutinas:** piel de mañana y de noche, maquillaje, pelo y cuidados semanales, armadas solo con lo que ella tiene.
- **Consultas:** feedback a partir de una foto del resultado o de una pregunta, con historial.
- **Novedades:** búsqueda web de lanzamientos recientes de sus marcas y cómo encajarían con lo que ya tiene.
- **Calendarios de adviento:** se pueden llevar varios a la vez, cada uno con sus cuentas. Cada ventanita se fotografía, el producto se suma al neceser y se busca su precio en Argentina (con proporción por tamaño si el mini no se vende) para calcular cuánto valió el calendario. Nunca busca el contenido del calendario, para no arruinar la sorpresa.
- **Foto oficial:** la app busca en la web la foto oficial del producto y la usa en lugar de la que se sacó (sola al guardar, si se activa en Ajustes → Ahorro) (se puede volver a "Mi foto" o sacar otra desde la ficha). Para los productos que ya estaban, hay un botón en el neceser.
- **Ingredientes:** por producto (o todos juntos) busca la lista INCI en la web (INCIDecoder, CosDNA, Skinsort, sitio oficial) y la analiza: puntaje, ingredientes clave con su valoración, alertas (retinoides, ácidos, fragancia, alérgenos, etc.), si es apto en embarazo o lactancia y consejos según su perfil. Los productos con reparos se marcan en el neceser y se pueden filtrar. Es orientativo, no reemplaza la consulta médica.
- **¿Me lo compro?:** foto del producto en la tienda (y de la lista de ingredientes, si se puede) y la app dice si conviene, si ya tiene algo parecido, con qué combina y si tiene algo que le cayó mal. Si lo compra, se suma al neceser con un toque.
- **Diario de reacciones:** en cada producto se anota cómo le cayó (me encantó, me irritó, me brotó…). La app cruza los ingredientes de lo que le cayó mal contra lo que tolera, muestra los sospechosos y avisa en los productos que los tienen. Se calcula en el celular, sin gastar API.
- **Consumo de la API:** en Ajustes, gasto estimado del mes (por función y por modelo), tokens, búsquedas web y un presupuesto mensual opcional con aviso al 80%.
- **Copia de seguridad:** se descarga un `.json` con todo, incluidas las fotos, y se puede restaurar.

## Estructura

```
index.html            Shell de la app
styles.css            Estilos (claro/oscuro automático)
manifest.webmanifest  Datos para instalar la app
sw.js                 Service worker (uso sin conexión)
js/app.js             Pantallas y navegación
js/ai.js              Prompts y llamadas a Claude (modelo y esquemas)
js/db.js              IndexedDB + exportar/importar copia
js/ui.js              Utilidades (fotos, markdown, toasts)
js/taxonomy.js        Tipos de producto en orden de aplicación (agrupa el inventario)
js/profile.js         Campos del perfil y guías "¿Cómo saberlo?"
js/icons.js           Íconos SVG
icons/                Íconos
```

No hay paso de compilación: se edita un archivo, se sube y listo. El SDK de Anthropic está incluido en `js/vendor/` (bundle de `@anthropic-ai/sdk@1.14.0`), así la app no depende de ningún CDN.

## Publicar en GitHub Pages (gratis)

Para que se pueda instalar como app hace falta HTTPS, y GitHub Pages lo da gratis.

1. Crear un repositorio en GitHub, por ejemplo `pame-beauty`. Puede ser privado si la cuenta tiene Pages para repos privados; si no, público (no contiene datos, solo el código).
2. Subir el contenido de esta carpeta a la rama `main`.
3. En el repo: **Settings → Pages → Source: Deploy from a branch → `main` / root**.
4. En 1 o 2 minutos queda en `https://<usuario>.github.io/pame-beauty/`.

## Instalar en el Android de Pame

1. Abrir la URL en **Chrome**.
2. Menú ⋮ → **Agregar a la pantalla principal** → **Instalar**.
3. Abrir la app desde el ícono → **Ajustes** → pegar la API key → **Probar**.
4. Completar **Mi perfil** (tipo de piel, pelo, preferencias).

Al instalarla, Chrome marca el almacenamiento como protegido y no lo borra aunque falte espacio. En Ajustes se ve si quedó protegido.

## API key de Claude

- Crearla en console.anthropic.com, una key **solo para esta app**.
- Ponerle un **límite de gasto mensual** a la cuenta o al workspace.
- Queda guardada en el celular. Por defecto no se incluye en la copia de seguridad.

## Copia de seguridad

Ajustes → **Descargar copia**. Se baja `pame-beauty-AAAA-MM-DD.json` a Descargas; conviene subirlo a Drive. La app avisa en el inventario si pasaron más de 30 días sin copia. Para recuperar: Ajustes → **Restaurar copia** (reemplaza los datos actuales).

## Mantenimiento

- **Cambiar el modelo o los prompts:** `js/ai.js` (constantes `MAIN`, `SEARCH` y `CHEAP`: qué modelo usa cada tarea; y las funciones `analyzePhoto`, `routine`, etc.).
- **Actualizar el SDK:** bajar el bundle nuevo de `https://esm.sh/@anthropic-ai/sdk@<versión>/es2022/sdk.bundle.mjs` a `js/vendor/`, cambiar el `import` de `js/ai.js` y la lista de `sw.js`.
- **Publicar cambios:** subirlos al repo. Si se cambia `sw.js`, subir la versión de `CACHE` (`pame-beauty-v2`, …) para forzar la actualización.

## Probar en la PC

```powershell
python -m http.server 8642
```

y abrir http://localhost:8642.
