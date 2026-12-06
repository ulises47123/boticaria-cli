// Modo desarrollador: los tipos de nodo de los flujos (el editor visual tipo n8n del panel web).
//
// Este archivo es el contrato entre las tres partes:
//   - el editor (panel/flujos.js) arma la paleta y los formularios con TIPOS_NODO (lo pide al guardián
//     con GET /flujos/tipos), así que agregar un nodo acá lo hace aparecer en el editor;
//   - el guardián y el bot guardan y leen config.flujos ya pasados por normalizarFlujos();
//   - el motor (bot/flujos.js) ejecuta cada tipo.
//
// Un flujo es un dibujo de nodos conectados:
//   { id, nombre, descripcion, activo, nodos: [{ id, tipo, x, y, datos }], conexiones: [{ desde, salida, hacia }] }
// Los disparadores no tienen entrada; el resto tiene una sola entrada. Las salidas de cada tipo tienen nombre
// (siguiente, si/no, ok/error, 1/2/3) y una conexión dice: «de la salida S del nodo A se sigue en el nodo B».
//
// En los campos de texto se pueden usar variables entre llaves: {texto}, {args}, {autor}, {respuesta.campo}...

export const VERSION_FLUJOS = 1

export const LIMITES = {
  flujos: 50,
  nodos: 150,
  conexiones: 400,
  textoCorto: 200,
  textoLargo: 4000,
  codigo: 8000,
}

export const CATEGORIAS = {
  disparador: { nombre: 'Disparadores', descripcion: 'Cuándo arranca el flujo', color: '#FF4DE1', icono: '▶' },
  condicion: { nombre: 'Condiciones', descripcion: 'Elegir un camino: sí o no', color: '#FFC94D', icono: '◆' },
  logica: { nombre: 'Lógica', descripcion: 'Variables, esperas, azar y código', color: '#00E5FF', icono: '⚙' },
  accion: { nombre: 'Acciones', descripcion: 'Lo que hace el bot', color: '#B4FF39', icono: '✦' },
  avanzado: { nombre: 'Avanzado', descripcion: 'IAs, base de datos, descargas, grupos y Termux', color: '#A78BFA', icono: '⚡' },
}

// Variables que siempre están (además de las que guarden los nodos).
export const VARIABLES = {
  texto: 'El mensaje completo',
  args: 'Lo que viene después del comando (/hola juan → juan)',
  comando: 'La palabra del comando, sin la barra',
  autor: 'El nombre de quien escribió',
  numero: 'El número de quien escribió',
  chat: 'El chat (para «Enviar a otro chat»)',
  grupo: 'El nombre del grupo (vacío en privado)',
  medio: 'imagen, video, sticker, audio o vacío',
  hora: 'La hora (HH:MM)',
  fecha: 'La fecha (DD/MM/AAAA)',
  dia: 'El día de la semana',
  azar: 'Un número al azar de 1 a 100',
  error: 'Qué falló (en las salidas «error»)',
  mencion: 'El primer número mencionado con @ (vacío si no hay)',
}

const OPERADORES_TEXTO = { contiene: 'contiene', igual: 'es igual a', empieza: 'empieza con', termina: 'termina con', regex: 'coincide con la expresión', vacio: 'está vacío' }
const OPERADORES_NUMERO = { mayor: '>', menor: '<', igual: '=', distinto: '≠', mayorIgual: '≥', menorIgual: '≤' }

// Tipos de campo: texto, textoLargo, codigo, numero (min, max), opcion (opciones), booleano, comando, hora
// Todos llevan clave, etiqueta y defecto; ayuda es opcional.
export const TIPOS_NODO = {
  // ---------- disparadores ----------
  'disparador.comando': {
    categoria: 'disparador',
    nombre: 'Comando',
    descripcion: 'Cuando alguien escribe /comando. Lo que viene después queda en {args}.',
    salidas: ['siguiente'],
    campos: [{ clave: 'nombre', tipo: 'comando', etiqueta: 'Comando (sin la barra)', defecto: 'hola', ayuda: 'Si se llama igual que un comando del bot, gana el flujo.' }],
  },
  'disparador.palabra': {
    categoria: 'disparador',
    nombre: 'Palabra clave',
    descripcion: 'Cuando un mensaje (sin barra) tiene alguna de estas palabras.',
    salidas: ['siguiente'],
    campos: [
      { clave: 'palabras', tipo: 'texto', etiqueta: 'Palabras (separadas por coma)', defecto: 'hola, buenas', max: 500 },
      { clave: 'modo', tipo: 'opcion', etiqueta: 'Cómo buscar', defecto: 'contiene', opciones: { contiene: 'Tiene la palabra', exacto: 'El mensaje es exactamente eso', empieza: 'Empieza con', regex: 'Expresión regular' } },
    ],
  },
  'disparador.mensaje': {
    categoria: 'disparador',
    nombre: 'Cualquier mensaje',
    descripcion: 'Con cada mensaje de texto que llega (sin barra).',
    salidas: ['siguiente'],
    campos: [{ clave: 'donde', tipo: 'opcion', etiqueta: 'Dónde', defecto: 'todos', opciones: { todos: 'Grupos y privados', grupos: 'Solo grupos', privados: 'Solo privados' } }],
  },
  'disparador.medio': {
    categoria: 'disparador',
    nombre: 'Llega una foto o video',
    descripcion: 'Cuando llega una foto, video, sticker o audio.',
    salidas: ['siguiente'],
    campos: [{ clave: 'tipoMedio', tipo: 'opcion', etiqueta: 'Qué tiene que llegar', defecto: 'cualquiera', opciones: { cualquiera: 'Cualquiera', imagen: 'Foto', video: 'Video', sticker: 'Sticker', audio: 'Audio' } }],
  },
  'disparador.intervalo': {
    categoria: 'disparador',
    nombre: 'Cada tantos minutos',
    descripcion: 'Arranca solo cada N minutos y escribe en el chat elegido.',
    salidas: ['siguiente'],
    campos: [
      { clave: 'minutos', tipo: 'numero', etiqueta: 'Cada cuántos minutos', defecto: 60, min: 5, max: 10080 },
      { clave: 'chat', tipo: 'texto', etiqueta: 'Chat (grupo o número)', defecto: '', max: 120, ayuda: 'Un número con código de país (5491122334455) o el id de un grupo (…@g.us).' },
    ],
  },
  'disparador.horario': {
    categoria: 'disparador',
    nombre: 'Todos los días a una hora',
    descripcion: 'Arranca solo a la hora elegida y escribe en el chat elegido.',
    salidas: ['siguiente'],
    campos: [
      { clave: 'hora', tipo: 'hora', etiqueta: 'Hora', defecto: '09:00' },
      { clave: 'dias', tipo: 'opcion', etiqueta: 'Qué días', defecto: 'todos', opciones: { todos: 'Todos los días', semana: 'Lunes a viernes', finde: 'Sábado y domingo' } },
      { clave: 'chat', tipo: 'texto', etiqueta: 'Chat (grupo o número)', defecto: '', max: 120, ayuda: 'Un número con código de país (5491122334455) o el id de un grupo (…@g.us).' },
    ],
  },

  // ---------- condiciones ----------
  'condicion.texto': {
    categoria: 'condicion',
    nombre: 'Si el texto…',
    descripcion: 'Compara un texto (puede tener variables).',
    salidas: ['si', 'no'],
    campos: [
      { clave: 'valor', tipo: 'texto', etiqueta: 'Texto a revisar', defecto: '{texto}', max: 500 },
      { clave: 'operador', tipo: 'opcion', etiqueta: 'Condición', defecto: 'contiene', opciones: OPERADORES_TEXTO },
      { clave: 'comparar', tipo: 'texto', etiqueta: 'Con', defecto: '', max: 500 },
      { clave: 'mayusculas', tipo: 'booleano', etiqueta: 'Distinguir mayúsculas', defecto: false },
    ],
  },
  'condicion.numero': {
    categoria: 'condicion',
    nombre: 'Si el número…',
    descripcion: 'Compara dos números (pueden ser variables, como un contador).',
    salidas: ['si', 'no'],
    campos: [
      { clave: 'a', tipo: 'texto', etiqueta: 'Número', defecto: '{contador}', max: 200 },
      { clave: 'operador', tipo: 'opcion', etiqueta: 'Condición', defecto: 'mayor', opciones: OPERADORES_NUMERO },
      { clave: 'b', tipo: 'texto', etiqueta: 'Contra', defecto: '10', max: 200 },
    ],
  },
  'condicion.chat': {
    categoria: 'condicion',
    nombre: 'Si es un grupo',
    descripcion: 'Sí: el mensaje vino de un grupo. No: de un privado.',
    salidas: ['si', 'no'],
    campos: [],
  },
  'condicion.persona': {
    categoria: 'condicion',
    nombre: 'Si la persona es…',
    descripcion: 'Según quién escribió (los niveles del panel).',
    salidas: ['si', 'no'],
    campos: [{ clave: 'nivel', tipo: 'opcion', etiqueta: 'Tiene que ser', defecto: 'dueno', opciones: { dueno: 'El dueño', admin: 'Administrador o dueño' } }],
  },
  'condicion.medio': {
    categoria: 'condicion',
    nombre: 'Si trae foto o video',
    descripcion: 'Si el mensaje (o el que responde) tiene una foto, video, sticker o audio.',
    salidas: ['si', 'no'],
    campos: [{ clave: 'tipoMedio', tipo: 'opcion', etiqueta: 'Qué tiene que traer', defecto: 'cualquiera', opciones: { cualquiera: 'Cualquiera', imagen: 'Foto', video: 'Video', sticker: 'Sticker', audio: 'Audio' } }],
  },
  'condicion.hora': {
    categoria: 'condicion',
    nombre: 'Si es entre horas',
    descripcion: 'Sí: la hora está en el rango (puede pasar la medianoche).',
    salidas: ['si', 'no'],
    campos: [
      { clave: 'desde', tipo: 'hora', etiqueta: 'Desde', defecto: '08:00' },
      { clave: 'hasta', tipo: 'hora', etiqueta: 'Hasta', defecto: '23:00' },
    ],
  },
  'condicion.azar': {
    categoria: 'condicion',
    nombre: 'Probabilidad',
    descripcion: 'Sí con la probabilidad elegida, si no, no.',
    salidas: ['si', 'no'],
    campos: [{ clave: 'porcentaje', tipo: 'numero', etiqueta: 'Probabilidad (%)', defecto: 50, min: 0, max: 100 }],
  },

  // ---------- lógica ----------
  'logica.variable': {
    categoria: 'logica',
    nombre: 'Guardar variable',
    descripcion: 'Guarda un valor para usarlo después como {nombre}.',
    salidas: ['siguiente'],
    campos: [
      { clave: 'nombre', tipo: 'texto', etiqueta: 'Nombre', defecto: 'mivariable', max: 40, ayuda: 'Letras, números y guion bajo.' },
      { clave: 'valor', tipo: 'texto', etiqueta: 'Valor', defecto: '{args}', max: 2000 },
      { clave: 'alcance', tipo: 'opcion', etiqueta: 'Cuánto dura', defecto: 'flujo', opciones: { flujo: 'Solo esta vez', chat: 'Siempre, en este chat', persona: 'Siempre, para esta persona', global: 'Siempre, para todos' } },
    ],
  },
  'logica.contador': {
    categoria: 'logica',
    nombre: 'Contador',
    descripcion: 'Suma o resta y lo recuerda. El resultado queda en {nombre}.',
    salidas: ['siguiente'],
    campos: [
      { clave: 'nombre', tipo: 'texto', etiqueta: 'Nombre', defecto: 'contador', max: 40 },
      { clave: 'operacion', tipo: 'opcion', etiqueta: 'Qué hacer', defecto: 'sumar', opciones: { sumar: 'Sumar', restar: 'Restar', reiniciar: 'Volver a cero', leer: 'Solo leerlo' } },
      { clave: 'cantidad', tipo: 'numero', etiqueta: 'Cantidad', defecto: 1, min: 1, max: 1000000 },
      { clave: 'alcance', tipo: 'opcion', etiqueta: 'De quién', defecto: 'chat', opciones: { chat: 'De este chat', persona: 'De esta persona', global: 'De todos' } },
    ],
  },
  'logica.esperar': {
    categoria: 'logica',
    nombre: 'Esperar',
    descripcion: 'Espera unos segundos antes de seguir.',
    salidas: ['siguiente'],
    campos: [{ clave: 'segundos', tipo: 'numero', etiqueta: 'Segundos', defecto: 3, min: 1, max: 600 }],
  },
  'logica.azar': {
    categoria: 'logica',
    nombre: 'Camino al azar',
    descripcion: 'Sigue por una de las salidas conectadas, elegida al azar.',
    salidas: ['1', '2', '3'],
    campos: [],
  },
  'logica.codigo': {
    categoria: 'logica',
    nombre: 'Código JavaScript',
    descripcion: 'Para usuarios avanzados: recibe vars y devuelve un objeto con variables nuevas.',
    salidas: ['ok', 'error'],
    campos: [
      {
        clave: 'codigo',
        tipo: 'codigo',
        etiqueta: 'Código',
        defecto: '// vars tiene todas las variables (vars.texto, vars.args...)\n// lo que devuelvas se guarda como variables\nconst palabras = vars.texto.split(/\\s+/).length\nreturn { palabras }',
        ayuda: 'Corre aislado y con 1 segundo como máximo. Sin require ni internet: para eso está «Pedido a internet».',
      },
    ],
  },
  'logica.detener': {
    categoria: 'logica',
    nombre: 'Terminar',
    descripcion: 'Corta el flujo acá.',
    salidas: [],
    campos: [],
  },

  // ---------- acciones ----------
  'accion.responder': {
    categoria: 'accion',
    nombre: 'Responder',
    descripcion: 'Contesta en el mismo chat.',
    salidas: ['siguiente'],
    campos: [
      { clave: 'texto', tipo: 'textoLargo', etiqueta: 'Mensaje', defecto: '¡Hola, {autor}!' },
      { clave: 'citar', tipo: 'booleano', etiqueta: 'Citar el mensaje', defecto: true },
    ],
  },
  'accion.enviar': {
    categoria: 'accion',
    nombre: 'Enviar a otro chat',
    descripcion: 'Manda un mensaje a otro chat (grupo o número).',
    salidas: ['siguiente'],
    campos: [
      { clave: 'chat', tipo: 'texto', etiqueta: 'Chat (grupo o número)', defecto: '', max: 120, ayuda: 'Un número con código de país o el id de un grupo (…@g.us). Puede ser {chat}.' },
      { clave: 'texto', tipo: 'textoLargo', etiqueta: 'Mensaje', defecto: '{autor} escribió: {texto}' },
    ],
  },
  'accion.reaccionar': {
    categoria: 'accion',
    nombre: 'Reaccionar',
    descripcion: 'Le pone una reacción (emoji) al mensaje.',
    salidas: ['siguiente'],
    campos: [{ clave: 'emoji', tipo: 'texto', etiqueta: 'Emoji', defecto: '👍', max: 16 }],
  },
  'accion.comando': {
    categoria: 'accion',
    nombre: 'Usar un comando del bot',
    descripcion: 'Hace lo mismo que si la persona escribiera ese comando (/s, /yt, /buscar...). Respeta los permisos.',
    salidas: ['siguiente'],
    campos: [{ clave: 'texto', tipo: 'texto', etiqueta: 'Comando', defecto: '/s {args}', max: 1000 }],
  },
  'accion.mica': {
    categoria: 'accion',
    nombre: 'Preguntarle a Mica (IA)',
    descripcion: 'La respuesta queda en {respuesta} (o en la variable que elijas).',
    salidas: ['ok', 'error'],
    campos: [
      { clave: 'pregunta', tipo: 'textoLargo', etiqueta: 'Pregunta', defecto: '{args}' },
      { clave: 'variable', tipo: 'texto', etiqueta: 'Guardar en la variable', defecto: 'respuesta', max: 40 },
    ],
  },
  'accion.http': {
    categoria: 'accion',
    nombre: 'Pedido a internet',
    descripcion: 'Llama a una página o API. Si contesta JSON se puede usar {resultado.campo}.',
    salidas: ['ok', 'error'],
    campos: [
      { clave: 'metodo', tipo: 'opcion', etiqueta: 'Método', defecto: 'GET', opciones: { GET: 'GET', POST: 'POST', PUT: 'PUT', DELETE: 'DELETE' } },
      { clave: 'url', tipo: 'texto', etiqueta: 'Dirección (https://...)', defecto: 'https://api.github.com/zen', max: 1000 },
      { clave: 'cabeceras', tipo: 'textoLargo', etiqueta: 'Cabeceras (una por renglón, Nombre: valor)', defecto: '' },
      { clave: 'cuerpo', tipo: 'textoLargo', etiqueta: 'Cuerpo (para POST/PUT)', defecto: '' },
      { clave: 'variable', tipo: 'texto', etiqueta: 'Guardar en la variable', defecto: 'resultado', max: 40 },
    ],
  },
  'accion.registro': {
    categoria: 'accion',
    nombre: 'Anotar en el historial',
    descripcion: 'Escribe una línea en el historial del panel (sirve para revisar qué pasó).',
    salidas: ['siguiente'],
    campos: [{ clave: 'texto', tipo: 'texto', etiqueta: 'Texto', defecto: 'Pasó por acá: {texto}', max: 500 }],
  },

  // ---------- avanzado (todo flujo corre solo con el modo desarrollador encendido desde Termux) ----------
  // «ayuda» a nivel de tipo: el editor la muestra arriba del formulario.
  'logica.extraer': {
    categoria: 'logica',
    nombre: 'Sacar datos del texto',
    descripcion: 'Busca enlaces, #etiquetas, @menciones, números o correos. Sí: encontró lo elegido.',
    salidas: ['si', 'no'],
    campos: [
      { clave: 'texto', tipo: 'texto', etiqueta: 'Texto donde buscar', defecto: '{texto}', max: 500 },
      { clave: 'buscar', tipo: 'opcion', etiqueta: 'Seguir por «sí» si hay', defecto: 'enlace', opciones: { enlace: 'un enlace', etiqueta: 'una #etiqueta', mencion: 'una @mención', numero: 'un número', email: 'un correo', algo: 'cualquiera de esos' } },
    ],
    ayuda: 'Deja {enlace}, {enlaces}, {etiqueta}, {etiquetas}, {mencion}, {menciones}, {numero_hallado}, {numeros} y {email}.',
  },
  'avanzado.ia': {
    categoria: 'avanzado',
    nombre: 'Preguntar a una IA',
    descripcion: 'Gemini, Grok, NVIDIA, OpenRouter, Groq, DeepSeek, OpenAI, Mistral u Ollama. La clave se carga aparte.',
    salidas: ['ok', 'error'],
    campos: [
      { clave: 'proveedor', tipo: 'opcion', etiqueta: 'IA', defecto: 'gemini', opciones: { gemini: 'Google Gemini', grok: 'xAI Grok', nvidia: 'NVIDIA', openrouter: 'OpenRouter', groq: 'Groq', deepseek: 'DeepSeek', openai: 'OpenAI', mistral: 'Mistral', ollama: 'Ollama (en el celu o la PC)', personalizado: 'Otra (compatible con OpenAI)' } },
      { clave: 'modelo', tipo: 'texto', etiqueta: 'Modelo (vacío = el recomendado)', defecto: '', max: 120 },
      { clave: 'url', tipo: 'texto', etiqueta: 'Dirección de la API (solo para «Otra» u Ollama)', defecto: '', max: 300 },
      { clave: 'sistema', tipo: 'textoLargo', etiqueta: 'Instrucciones (cómo tiene que contestar)', defecto: 'Respondé corto y claro, en español rioplatense.' },
      { clave: 'pregunta', tipo: 'textoLargo', etiqueta: 'Pregunta', defecto: '{args}' },
      { clave: 'memoria', tipo: 'booleano', etiqueta: 'Recordar la charla de cada chat', defecto: false },
      { clave: 'variable', tipo: 'texto', etiqueta: 'Guardar la respuesta en', defecto: 'respuesta', max: 40 },
    ],
    ayuda: 'Las claves se cargan en «Claves de IA» (o en Termux: boticaria desarrollador claves). Nunca quedan en el flujo ni se exportan.',
  },
  'avanzado.sql': {
    categoria: 'avanzado',
    nombre: 'Base de datos (SQLite)',
    descripcion: 'Guarda y consulta datos en una base SQLite del celu. Los valores van con ? (así nadie te mete SQL).',
    salidas: ['ok', 'error'],
    campos: [
      { clave: 'base', tipo: 'texto', etiqueta: 'Nombre de la base', defecto: 'mibase', max: 40 },
      { clave: 'consulta', tipo: 'codigo', etiqueta: 'SQL (las {variables} no se reemplazan acá: usá ?)', defecto: 'CREATE TABLE IF NOT EXISTS notas (id INTEGER PRIMARY KEY, chat TEXT, autor TEXT, texto TEXT, fecha TEXT DEFAULT CURRENT_TIMESTAMP)' },
      { clave: 'parametros', tipo: 'textoLargo', etiqueta: 'Valores para cada ? (uno por renglón, con variables)', defecto: '' },
      { clave: 'variable', tipo: 'texto', etiqueta: 'Guardar el resultado en', defecto: 'filas', max: 40 },
    ],
    ayuda: 'Un SELECT deja {filas} (la lista), {filas_cantidad} y {filas_primera.columna}. Los que cambian datos dejan {filas_cambios} y {filas_id}. En la prueba la base se abre solo para leer.',
  },
  'avanzado.descargar': {
    categoria: 'avanzado',
    nombre: 'Bajar video o página',
    descripcion: 'Toma el primer enlace del texto, baja el video, el audio o el texto y lo manda al chat (usa yt-dlp).',
    salidas: ['ok', 'error'],
    campos: [
      { clave: 'enlace', tipo: 'texto', etiqueta: 'Texto con el enlace', defecto: '{texto}', max: 1000 },
      { clave: 'entregar', tipo: 'opcion', etiqueta: 'Qué mandar', defecto: 'video', opciones: { video: 'El video', audio: 'Solo el audio', texto: 'El texto en un mensaje', txt: 'El texto en un archivo .txt', ambos: 'El video y el .txt', nada: 'Nada (solo guardar los datos)' } },
      { clave: 'calidad', tipo: 'opcion', etiqueta: 'Calidad', defecto: 'media', opciones: { baja: 'Liviana (hasta 480p)', media: 'Media (hasta 720p)', alta: 'La mejor que entre' } },
      { clave: 'buscar', tipo: 'booleano', etiqueta: 'Si no hay enlace, buscar el texto (o la #etiqueta) en YouTube', defecto: false },
      { clave: 'maxMB', tipo: 'numero', etiqueta: 'Tamaño máximo (MB)', defecto: 50, min: 1, max: 100 },
      { clave: 'variable', tipo: 'texto', etiqueta: 'Guardar los datos en', defecto: 'descarga', max: 40 },
    ],
    ayuda: 'Deja {descarga.titulo}, {descarga.autor}, {descarga.duracion}, {descarga.url} y {descarga.descripcion}. En la prueba solo se leen los datos, no se baja nada.',
  },
  'avanzado.archivo': {
    categoria: 'avanzado',
    nombre: 'Mandar archivo o imagen',
    descripcion: 'Manda al chat una imagen, video, audio o documento desde una dirección de internet.',
    salidas: ['ok', 'error'],
    campos: [
      { clave: 'origen', tipo: 'texto', etiqueta: 'Dirección (https://...)', defecto: '', max: 1000 },
      { clave: 'tipo', tipo: 'opcion', etiqueta: 'Mandar como', defecto: 'auto', opciones: { auto: 'Automático', imagen: 'Imagen', video: 'Video', audio: 'Audio', documento: 'Documento' } },
      { clave: 'leyenda', tipo: 'texto', etiqueta: 'Texto que lo acompaña', defecto: '', max: 1000 },
    ],
  },
  'avanzado.grupo': {
    categoria: 'avanzado',
    nombre: 'Administrar el grupo',
    descripcion: 'Cerrar o abrir el grupo, cambiar nombre o descripción, sacar o hacer admin. El bot tiene que ser admin.',
    salidas: ['ok', 'error'],
    campos: [
      { clave: 'accion', tipo: 'opcion', etiqueta: 'Qué hacer', defecto: 'cerrar', opciones: { cerrar: 'Cerrar (solo admins escriben)', abrir: 'Abrir (todos escriben)', nombre: 'Cambiar el nombre', descripcion: 'Cambiar la descripción', sacar: 'Sacar a una persona', admin: 'Hacer admin a una persona', quitarAdmin: 'Quitarle el admin a una persona' } },
      { clave: 'grupo', tipo: 'texto', etiqueta: 'Grupo (vacío = el chat del mensaje)', defecto: '', max: 120 },
      { clave: 'valor', tipo: 'texto', etiqueta: 'Nombre, descripción o persona (número o {mencion})', defecto: '', max: 500 },
    ],
  },
  'avanzado.termux': {
    categoria: 'avanzado',
    nombre: 'Comando de Termux',
    descripcion: 'Corre un comando en el celu (por ejemplo termux-notification o un script tuyo). En la prueba no se corre.',
    salidas: ['ok', 'error'],
    campos: [
      { clave: 'comando', tipo: 'codigo', etiqueta: 'Comando (las {variables} no se reemplazan: usá $1, $2... o $BOTI_TEXTO)', defecto: 'echo "Hola $1"' },
      { clave: 'argumentos', tipo: 'textoLargo', etiqueta: 'Valores para $1, $2... (uno por renglón, con variables)', defecto: '{autor}' },
      { clave: 'segundos', tipo: 'numero', etiqueta: 'Tiempo máximo (segundos)', defecto: 20, min: 1, max: 300 },
      { clave: 'variable', tipo: 'texto', etiqueta: 'Guardar lo que imprime en', defecto: 'salida', max: 40 },
    ],
    ayuda: 'Las variables del mensaje también llegan como $BOTI_TEXTO, $BOTI_ARGS, $BOTI_AUTOR, $BOTI_NUMERO, $BOTI_CHAT y $BOTI_GRUPO.',
  },
}

// Las IAs que entiende «Preguntar a una IA»: todas hablan el formato de OpenAI (chat/completions).
// La clave de cada una se guarda aparte (claves-ia.json en la carpeta de datos), nunca en el flujo.
export const PROVEEDORES_IA = {
  gemini: { nombre: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', modelo: 'gemini-2.5-flash', clave: true, donde: 'aistudio.google.com/apikey' },
  grok: { nombre: 'xAI Grok', base: 'https://api.x.ai/v1', modelo: 'grok-3-mini', clave: true, donde: 'console.x.ai' },
  nvidia: { nombre: 'NVIDIA', base: 'https://integrate.api.nvidia.com/v1', modelo: 'meta/llama-3.3-70b-instruct', clave: true, donde: 'build.nvidia.com' },
  openrouter: { nombre: 'OpenRouter', base: 'https://openrouter.ai/api/v1', modelo: 'openrouter/auto', clave: true, donde: 'openrouter.ai/keys' },
  groq: { nombre: 'Groq', base: 'https://api.groq.com/openai/v1', modelo: 'llama-3.3-70b-versatile', clave: true, donde: 'console.groq.com/keys' },
  deepseek: { nombre: 'DeepSeek', base: 'https://api.deepseek.com/v1', modelo: 'deepseek-chat', clave: true, donde: 'platform.deepseek.com' },
  openai: { nombre: 'OpenAI', base: 'https://api.openai.com/v1', modelo: 'gpt-4o-mini', clave: true, donde: 'platform.openai.com/api-keys' },
  mistral: { nombre: 'Mistral', base: 'https://api.mistral.ai/v1', modelo: 'mistral-small-latest', clave: true, donde: 'console.mistral.ai' },
  ollama: { nombre: 'Ollama', base: 'http://127.0.0.1:11434/v1', modelo: 'llama3.2', clave: false, donde: '' },
  personalizado: { nombre: 'Otra (compatible con OpenAI)', base: '', modelo: '', clave: true, donde: '' },
}

// ---------- normalizar (lo usan el guardián y el bot antes de guardar o ejecutar) ----------

const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const ID = /^[A-Za-z0-9_-]{1,40}$/
const NOMBRE_VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/

/** Saca los caracteres de control (deja salto de renglón y tabulación si se permiten). */
function limpiarTexto(x, max, renglones) {
  if (typeof x !== 'string' && typeof x !== 'number') return null
  const s = String(x).replace(renglones ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g, '')
  return s.slice(0, max)
}

function valorDeCampo(campo, x) {
  switch (campo.tipo) {
    case 'texto': {
      const s = limpiarTexto(x, campo.max || LIMITES.textoCorto, false)
      return s === null ? campo.defecto : s
    }
    case 'textoLargo': {
      const s = limpiarTexto(x, campo.max || LIMITES.textoLargo, true)
      return s === null ? campo.defecto : s
    }
    case 'codigo': {
      const s = limpiarTexto(x, LIMITES.codigo, true)
      return s === null ? campo.defecto : s
    }
    case 'numero': {
      const n = Number(x)
      if (x === '' || x === null || !Number.isFinite(n)) return campo.defecto
      return Math.min(campo.max ?? Infinity, Math.max(campo.min ?? -Infinity, n))
    }
    case 'opcion':
      return typeof x === 'string' && Object.hasOwn(campo.opciones, x) ? x : campo.defecto
    case 'booleano':
      return typeof x === 'boolean' ? x : campo.defecto
    case 'comando': {
      const s = typeof x === 'string' ? x.trim().replace(/^[\/!.]+/, '').toLowerCase() : ''
      return /^[a-z0-9áéíóúñü_-]{1,30}$/.test(s) ? s : campo.defecto
    }
    case 'hora': {
      const m = typeof x === 'string' ? x.match(/^(\d{1,2}):(\d{2})$/) : null
      if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return campo.defecto
      return `${m[1].padStart(2, '0')}:${m[2]}`
    }
    default:
      return campo.defecto
  }
}

/** Los datos de un nodo con todos sus campos, cada uno válido (los que sobran se descartan). */
export function datosDeNodo(tipo, datos) {
  const definicion = TIPOS_NODO[tipo]
  const entrada = esObjeto(datos) ? datos : {}
  const salida = {}
  for (const campo of definicion?.campos || []) salida[campo.clave] = valorDeCampo(campo, entrada[campo.clave])
  return salida
}

/** Un nombre de variable válido, o el de repuesto. */
export const nombreDeVariable = (x, repuesto) => (typeof x === 'string' && NOMBRE_VARIABLE.test(x.trim()) ? x.trim() : repuesto)

function coordenada(x) {
  const n = Number(x)
  return Number.isFinite(n) ? Math.round(Math.min(100000, Math.max(-100000, n))) : 0
}

/** Un flujo válido, o null si no se puede rescatar. */
export function normalizarFlujo(entrada, indice = 0) {
  if (!esObjeto(entrada)) return null
  const id = typeof entrada.id === 'string' && ID.test(entrada.id) ? entrada.id : `flujo${indice + 1}`
  const nodos = []
  const porId = new Map()
  for (const n of Array.isArray(entrada.nodos) ? entrada.nodos : []) {
    if (nodos.length >= LIMITES.nodos) break
    if (!esObjeto(n) || typeof n.id !== 'string' || !ID.test(n.id) || porId.has(n.id)) continue
    if (!Object.hasOwn(TIPOS_NODO, n.tipo)) continue
    const nodo = { id: n.id, tipo: n.tipo, x: coordenada(n.x), y: coordenada(n.y), datos: datosDeNodo(n.tipo, n.datos) }
    nodos.push(nodo)
    porId.set(nodo.id, nodo)
  }
  const conexiones = []
  const vistas = new Set()
  for (const c of Array.isArray(entrada.conexiones) ? entrada.conexiones : []) {
    if (conexiones.length >= LIMITES.conexiones) break
    if (!esObjeto(c)) continue
    const desde = porId.get(c.desde)
    const hacia = porId.get(c.hacia)
    if (!desde || !hacia || desde === hacia) continue
    if (!TIPOS_NODO[desde.tipo].salidas.includes(c.salida)) continue
    if (TIPOS_NODO[hacia.tipo].categoria === 'disparador') continue // los disparadores no tienen entrada
    const clave = `${c.desde}|${c.salida}|${c.hacia}`
    if (vistas.has(clave)) continue
    vistas.add(clave)
    conexiones.push({ desde: c.desde, salida: c.salida, hacia: c.hacia })
  }
  return {
    id,
    nombre: (limpiarTexto(entrada.nombre, 60, false) || '').trim() || 'Flujo sin nombre',
    descripcion: (limpiarTexto(entrada.descripcion, 300, true) || '').trim(),
    activo: typeof entrada.activo === 'boolean' ? entrada.activo : false,
    nodos,
    conexiones,
  }
}

/** La lista de flujos de la configuración, válida y sin ids repetidos. */
export function normalizarFlujos(entrada) {
  const salida = []
  const ids = new Set()
  for (const f of Array.isArray(entrada) ? entrada : []) {
    if (salida.length >= LIMITES.flujos) break
    const flujo = normalizarFlujo(f, salida.length)
    if (!flujo) continue
    let id = flujo.id
    for (let i = 2; ids.has(id); i++) id = `${flujo.id.slice(0, 36)}-${i}`
    ids.add(id)
    salida.push({ ...flujo, id })
  }
  return salida
}

/** Todo lo que el editor necesita saber (GET /flujos/tipos). */
export function catalogo() {
  return { version: VERSION_FLUJOS, limites: LIMITES, categorias: CATEGORIAS, variables: VARIABLES, tipos: TIPOS_NODO, proveedores: Object.fromEntries(Object.entries(PROVEEDORES_IA).map(([k, p]) => [k, { nombre: p.nombre, clave: p.clave, donde: p.donde, modelo: p.modelo }])) }
}
