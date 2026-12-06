// Pruebas de las utilidades avanzadas, sin WhatsApp ni red real: node prueba-avanzado.js
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { bajarArchivo, borrarArchivos, consultarSQL, correrTermux, descargarEnlace, ejecutarProceso, esRedInterna, extraerDatos, limpiarDescargas, preguntarIA } from './flujos-avanzado.js'

// ---------- ayudas ----------

const SALTEADA = 'SALTEADA'
const MB_PRUEBA = 1024 * 1024
const dirPrueba = mkdtempSync(join(tmpdir(), 'boti-av-'))

/** Un fetch falso que responde lo que le digas y guarda cada pedido. */
function fetchFalso(respuesta) {
  const llamadas = []
  const fn = async (url, opciones = {}) => {
    llamadas.push({ url, opciones })
    return typeof respuesta === 'function' ? respuesta(url, opciones) : respuesta
  }
  fn.llamadas = llamadas
  return fn
}

const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })

/** Lo que devuelve yt-dlp cuando todo sale bien: el JSON de datos y el archivo bajado al final. */
function ejecutarYtDlp({ info, ffmpeg = true, archivo = 'bajada.mp4', contenido = 'video' } = {}) {
  const llamadas = []
  const fn = async (programa, args, opciones) => {
    llamadas.push({ programa, args, opciones })
    if (programa === 'ffmpeg') {
      if (!ffmpeg) throw Object.assign(new Error('no existe'), { code: 'ENOENT' })
      return { codigo: 0, stdout: 'ffmpeg version 6', stderr: '' }
    }
    if (args.includes('--dump-single-json')) return { codigo: 0, stdout: JSON.stringify(info), stderr: '' }
    const salida = args[args.indexOf('-o') + 1]
    const ruta = join(dirname(salida), archivo)
    mkdirSync(dirname(ruta), { recursive: true })
    writeFileSync(ruta, contenido)
    return { codigo: 0, stdout: `${ruta}\n`, stderr: '' }
  }
  fn.llamadas = llamadas
  return fn
}

// ---------- pruebas ----------

const pruebas = []
const prueba = (nombre, fn) => pruebas.push([nombre, fn])

// -- ejecutarProceso --

prueba('ejecutarProceso: junta la salida y respeta el tope', async () => {
  const r = await ejecutarProceso(process.execPath, ['-e', 'process.stdout.write("hola")'])
  assert.equal(r.codigo, 0)
  assert.equal(r.stdout, 'hola')
  const grande = await ejecutarProceso(process.execPath, ['-e', 'process.stdout.write("a".repeat(5000))'], { maxSalida: 100 })
  assert.equal(grande.stdout.length, 100)
})

prueba('ejecutarProceso: programa inexistente rechaza con ENOENT', async () => {
  await assert.rejects(ejecutarProceso('programa-que-no-existe-boticaria-xyz', []), (e) => e.code === 'ENOENT')
})

prueba('ejecutarProceso: tiempo agotado mata el proceso y marca tiempo', async () => {
  await assert.rejects(
    ejecutarProceso(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { timeoutMs: 300 }),
    (e) => e.tiempo === true && e.message === 'Tardó demasiado y se cortó.',
  )
})

// -- extraerDatos --

prueba('extraerDatos: enlace con punto final y www sin protocolo', () => {
  const a = extraerDatos('mirá https://youtu.be/abc123. Gracias')
  assert.equal(a.enlace, 'https://youtu.be/abc123')
  assert.deepEqual(a.enlaces, ['https://youtu.be/abc123'])
  const b = extraerDatos('www.ejemplo.com/nota, chau')
  assert.equal(b.enlace, 'https://www.ejemplo.com/nota')
  const c = extraerDatos('https://a.com/x https://a.com/x')
  assert.deepEqual(c.enlaces, ['https://a.com/x'])
})

prueba('extraerDatos: etiquetas con tilde, repetidas en minúscula', () => {
  const r = extraerDatos('#Cumbia #cumbia #Ñandú #música')
  assert.deepEqual(r.etiquetas, ['Cumbia', 'Ñandú', 'música'])
  assert.equal(r.etiqueta, 'Cumbia')
})

prueba('extraerDatos: menciones de 6 a 15 dígitos y números', () => {
  const m = extraerDatos('hola @123456789 y @12 no')
  assert.deepEqual(m.menciones, ['123456789'])
  assert.equal(m.mencion, '123456789')
  const n = extraerDatos('pagá 250 y -3,5 https://x.com/a/123')
  assert.deepEqual(n.numeros, ['250', '-3,5'])
  assert.equal(n.numero_hallado, '250')
})

prueba('extraerDatos: correos y texto vacío o que no es texto', () => {
  const e = extraerDatos('escribime a ana.perez+x@mail.com.ar gracias')
  assert.deepEqual(e.emails, ['ana.perez+x@mail.com.ar'])
  assert.equal(e.email, 'ana.perez+x@mail.com.ar')
  assert.deepEqual(e.numeros, [])
  for (const vacio of ['', null, 42]) {
    const r = extraerDatos(vacio)
    assert.deepEqual(r, {
      enlaces: [], enlace: '', etiquetas: [], etiqueta: '', menciones: [], mencion: '',
      numeros: [], numero_hallado: '', emails: [], email: '',
    })
  }
})

// -- esRedInterna --

prueba('esRedInterna: direcciones internas dan true', () => {
  const internas = [
    'http://localhost:8080', 'http://mi.local', 'http://algo.internal/x', 'http://0.0.0.0',
    'http://[::1]/', 'http://127.0.0.1', 'http://10.1.2.3', 'http://192.168.0.5', 'http://172.16.0.1',
    'http://172.31.255.1', 'http://169.254.1.1', 'http://100.64.0.1', 'http://100.127.1.1',
    'http://[fd00::1]/', 'http://[fe80::1]/', 'no es url',
  ]
  for (const u of internas) assert.equal(esRedInterna(u), true, u)
})

prueba('esRedInterna: direcciones públicas dan false', () => {
  const publicas = ['https://youtube.com', 'https://172.32.0.1', 'https://100.128.0.1', 'https://fcbarcelona.com', 'https://8.8.8.8', 'https://[2001:db8::1]/']
  for (const u of publicas) assert.equal(esRedInterna(u), false, u)
})

// -- preguntarIA --

prueba('preguntarIA: Gemini arma la URL, el Bearer, el modelo por defecto y el mensaje de sistema', async () => {
  const f = fetchFalso(() => json({ choices: [{ message: { content: ' Hola ' } }] }))
  const r = await preguntarIA({
    proveedor: 'gemini', clave: 'CLAVE-K1', sistema: 'Sé breve', mensajes: [{ role: 'user', content: 'hola' }], fetchImpl: f,
  })
  assert.deepEqual(r, { texto: 'Hola', modelo: 'gemini-2.5-flash' })
  const [pedido] = f.llamadas
  assert.equal(pedido.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions')
  assert.equal(pedido.opciones.headers.authorization, 'Bearer CLAVE-K1')
  const cuerpo = JSON.parse(pedido.opciones.body)
  assert.equal(cuerpo.model, 'gemini-2.5-flash')
  assert.deepEqual(cuerpo.messages[0], { role: 'system', content: 'Sé breve' })
  assert.deepEqual(cuerpo.messages[1], { role: 'user', content: 'hola' })
})

prueba('preguntarIA: OpenRouter manda las cabeceras de referencia', async () => {
  const f = fetchFalso(() => json({ choices: [{ message: { content: 'ok' } }] }))
  await preguntarIA({ proveedor: 'openrouter', clave: 'k', fetchImpl: f })
  assert.equal(f.llamadas[0].opciones.headers['X-Title'], 'la boticaria')
  assert.equal(f.llamadas[0].opciones.headers['HTTP-Referer'], 'https://github.com/ulises47123/boticaria-cli')
})

prueba('preguntarIA: 401 da el mensaje de clave', async () => {
  const f = fetchFalso(() => json({ error: { message: 'Invalid key' } }, 401))
  await assert.rejects(
    preguntarIA({ proveedor: 'groq', clave: 'k', fetchImpl: f }),
    { message: 'La clave de Groq no sirve (o no tiene permiso para ese modelo).' },
  )
})

prueba('preguntarIA: el error del servidor nunca muestra la clave', async () => {
  const f = fetchFalso(() => json({ error: { message: 'clave inválida: CLAVE-SECRETA-123' } }, 400))
  await assert.rejects(preguntarIA({ proveedor: 'mistral', clave: 'CLAVE-SECRETA-123', fetchImpl: f }), (e) => {
    assert.match(e.message, /contestó 400: clave inválida: \*\*\*/)
    assert.doesNotMatch(e.message, /CLAVE-SECRETA-123/)
    return true
  })
})

prueba('preguntarIA: falta la clave, proveedor desconocido y modelo vacío', async () => {
  await assert.rejects(preguntarIA({ proveedor: 'gemini', fetchImpl: fetchFalso(json({})) }), (e) => e.message.startsWith('Falta la clave de Google Gemini.'))
  await assert.rejects(preguntarIA({ proveedor: 'inventada', fetchImpl: fetchFalso(json({})) }), { message: 'Esa IA no se conoce.' })
  await assert.rejects(preguntarIA({ proveedor: 'personalizado', url: 'https://mi.server/v1', clave: 'k', fetchImpl: fetchFalso(json({})) }), { message: 'Poné el nombre del modelo.' })
})

prueba('preguntarIA: Ollama sin clave anda y el contenido viene en partes', async () => {
  const f = fetchFalso(() => json({ choices: [{ message: { content: [{ type: 'text', text: 'Hola ' }, { type: 'text', text: 'mundo' }] } }] }))
  const r = await preguntarIA({ proveedor: 'ollama', fetchImpl: f })
  assert.equal(r.texto, 'Hola mundo')
  assert.equal(r.modelo, 'llama3.2')
  assert.equal(f.llamadas[0].url, 'http://127.0.0.1:11434/v1/chat/completions')
  assert.equal(f.llamadas[0].opciones.headers.authorization, undefined)
})

prueba('preguntarIA: tiempo agotado y dirección que no es http', async () => {
  const colgado = (_url, { signal }) => new Promise((_, rechazar) => {
    signal.addEventListener('abort', () => rechazar(Object.assign(new Error('abort'), { name: 'AbortError' })))
  })
  await assert.rejects(preguntarIA({ proveedor: 'ollama', fetchImpl: colgado, timeoutMs: 50 }), { message: 'Ollama tardó demasiado en contestar.' })
  await assert.rejects(preguntarIA({ proveedor: 'personalizado', url: 'ftp://x.com', clave: 'k', modelo: 'm', fetchImpl: fetchFalso(json({})) }), { message: 'La dirección de la API no es válida.' })
})

// -- descargarEnlace --

prueba('descargarEnlace: video con ffmpeg arma los argumentos y el archivo', async () => {
  const ejecutar = ejecutarYtDlp({
    info: { title: 'Cumbia', uploader: 'Canal', duration: 125, webpage_url: 'https://www.youtube.com/watch?v=abc', description: 'desc' },
  })
  const f = fetchFalso(() => new Response('no debería llamarse'))
  const r = await descargarEnlace({ dir: dirPrueba, texto: 'mirá https://youtu.be/abc', entregar: 'video', ejecutar, fetchImpl: f })
  assert.equal(r.archivos[0].tipo, 'video')
  assert.equal(r.archivos[0].mimetype, 'video/mp4')
  assert.equal(r.archivos[0].nombre, 'Cumbia.mp4')
  assert.equal(r.datos.duracion, '2:05')
  assert.equal(r.datos.fuente, 'yt-dlp')
  assert.equal(r.texto, '')
  assert.equal(f.llamadas.length, 0)
  const bajada = ejecutar.llamadas.find((c) => c.programa === 'yt-dlp' && !c.args.includes('--dump-single-json'))
  assert.ok(bajada.args.includes('--max-filesize'))
  assert.equal(bajada.args[bajada.args.indexOf('--max-filesize') + 1], '50M')
  assert.ok(bajada.args.includes('--merge-output-format'))
  assert.equal(bajada.args.at(-1), 'https://www.youtube.com/watch?v=abc')
  assert.equal(readFileSync(r.archivos[0].ruta, 'utf8'), 'video')
})

prueba('descargarEnlace: búsqueda usa las etiquetas primero y acepta playlist', async () => {
  const ejecutar = ejecutarYtDlp({ info: { _type: 'playlist', entries: [{ title: 'X', webpage_url: 'https://youtu.be/zz', duration: 60 }] } })
  const r = await descargarEnlace({ dir: dirPrueba, texto: '#cumbia los palmeras', buscar: true, soloDatos: true, ejecutar, fetchImpl: fetchFalso(json({})) })
  assert.equal(ejecutar.llamadas[0].args.at(-1), 'ytsearch1:cumbia')
  assert.equal(r.datos.titulo, 'X')
  assert.equal(r.datos.url, 'https://youtu.be/zz')
  assert.equal(r.datos.duracion, '1:00')
  assert.deepEqual(r.archivos, [])
  const vacia = ejecutarYtDlp({ info: { _type: 'playlist', entries: [] } })
  await assert.rejects(descargarEnlace({ dir: dirPrueba, texto: 'algo', buscar: true, ejecutar: vacia }), { message: 'La búsqueda no encontró nada.' })
})

prueba('descargarEnlace: sin enlace ni búsqueda, y enlace a red interna', async () => {
  await assert.rejects(descargarEnlace({ dir: dirPrueba, texto: 'hola' }), { message: 'No encontré ningún enlace en el mensaje.' })
  await assert.rejects(descargarEnlace({ dir: dirPrueba, texto: 'https://192.168.0.1/x' }), { message: 'Ese enlace apunta a una red interna: no se baja.' })
})

prueba('descargarEnlace: ENOENT de yt-dlp pide instalarlo', async () => {
  const ejecutar = async () => { throw Object.assign(new Error('nope'), { code: 'ENOENT' }) }
  await assert.rejects(descargarEnlace({ dir: dirPrueba, texto: 'https://youtu.be/abc', ejecutar }), { message: 'Falta yt-dlp. En Termux: pkg install yt-dlp' })
})

prueba('descargarEnlace: modo página con entrega txt saca el script', async () => {
  const ejecutar = async (programa, args) => {
    if (programa === 'yt-dlp') return { codigo: 1, stdout: '', stderr: 'ERROR: Unsupported URL: https://ejemplo.com/nota' }
    throw new Error('no debería correr ' + programa)
  }
  const html = '<html><head><title>Título tabla</title><meta property="og:title" content="Nota &amp; más">'
    + '<meta property="og:description" content="Resumen"><script>var x = 1</script></head>'
    + '<body><p>Cuerpo del texto</p></body></html>'
  const f = fetchFalso(() => new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }))
  const r = await descargarEnlace({ dir: dirPrueba, texto: 'https://ejemplo.com/nota', entregar: 'txt', ejecutar, fetchImpl: f })
  assert.equal(r.datos.fuente, 'pagina')
  assert.equal(r.datos.titulo, 'Nota & más')
  assert.equal(r.archivos.length, 1)
  assert.equal(r.archivos[0].tipo, 'documento')
  assert.equal(r.archivos[0].mimetype, 'text/plain')
  const contenido = readFileSync(r.archivos[0].ruta, 'utf8')
  assert.match(contenido, /Resumen/)
  assert.match(contenido, /Cuerpo del texto/)
  assert.doesNotMatch(contenido, /var x/)
})

prueba('descargarEnlace: soloDatos no llama a la bajada', async () => {
  const ejecutar = ejecutarYtDlp({ info: { title: 'Solo datos', duration: 10, webpage_url: 'https://youtu.be/q' } })
  const r = await descargarEnlace({ dir: dirPrueba, texto: 'https://youtu.be/q', entregar: 'video', soloDatos: true, ejecutar })
  assert.equal(r.datos.titulo, 'Solo datos')
  assert.deepEqual(r.archivos, [])
  assert.equal(ejecutar.llamadas.some((c) => c.args.includes('--max-filesize')), false)
})

prueba('descargarEnlace: archivo que pasa maxMB da error y no deja nada', async () => {
  const ejecutar = ejecutarYtDlp({
    info: { title: 'Grande', webpage_url: 'https://youtu.be/g' },
    contenido: 'x'.repeat(2 * 1024 * 1024),
  })
  await assert.rejects(
    descargarEnlace({ dir: dirPrueba, texto: 'https://youtu.be/g', entregar: 'video', maxMB: 1, ejecutar }),
    { message: 'No se pudo bajar: pasa los 1 MB o no hay un formato que sirva.' },
  )
})

prueba('bajarArchivo: tope de tamaño corta la bajada directa', async () => {
  const f = fetchFalso(() => new Response('x'.repeat(2 * MB_PRUEBA), { status: 200, headers: { 'content-type': 'video/mp4' } }))
  await assert.rejects(bajarArchivo({ dir: dirPrueba, url: 'https://ejemplo.com/clip.mp4', maxMB: 1, fetchImpl: f }), { message: 'El archivo pasa los 1 MB.' })
})

prueba('bajarArchivo: imagen con tipo automático y nombre por mime', async () => {
  const f = fetchFalso(() => new Response('abc', { status: 200, headers: { 'content-type': 'image/png' } }))
  const r = await bajarArchivo({ dir: dirPrueba, url: 'https://ejemplo.com/foto', fetchImpl: f })
  assert.equal(r.tipo, 'imagen')
  assert.equal(r.nombre, 'foto.png')
  assert.equal(r.mimetype, 'image/png')
  assert.equal(readFileSync(r.ruta, 'utf8'), 'abc')
  await assert.rejects(bajarArchivo({ dir: dirPrueba, url: 'ftp://x.com/a' }), { message: 'La dirección tiene que empezar con http:// o https://' })
})

prueba('limpiarDescargas y borrarArchivos: no tiran error y borran lo que toca', () => {
  const dir = mkdtempSync(join(tmpdir(), 'boti-av-lim-'))
  const viejo = join(dir, 'descargas', 'viejo')
  mkdirSync(viejo, { recursive: true })
  const antes = Date.now() - 2 * 60 * 60 * 1000
  utimesSync(viejo, antes / 1000, antes / 1000)
  limpiarDescargas(dir)
  assert.equal(existsSync(viejo), false)
  const carpeta = join(dir, 'descargas', 'nueva')
  mkdirSync(carpeta, { recursive: true })
  const ruta = join(carpeta, 'a.txt')
  writeFileSync(ruta, 'x')
  borrarArchivos([{ ruta }, null, { ruta: join(dir, 'no-existe', 'b') }])
  assert.equal(existsSync(ruta), false)
  assert.equal(existsSync(carpeta), false)
  borrarArchivos('no es lista')
  rmSync(dir, { recursive: true, force: true })
})

// -- correrTermux --

prueba('correrTermux: pasa -c, boticaria, argumentos y solo las BOTI_ en el entorno', async () => {
  const llamadas = []
  const ejecutar = async (shell, args, opciones) => {
    llamadas.push({ shell, args, opciones })
    return { codigo: 0, stdout: 'hola\n', stderr: '' }
  }
  const r = await correrTermux({
    comando: 'echo $BOTI_TEXTO', argumentos: ['uno'], segundos: 5,
    entorno: { BOTI_TEXTO: 'hola', CLAVE_IA: 'secreta', 'boti_x': '1' }, ejecutar,
  })
  assert.equal(r.salida, 'hola')
  assert.equal(r.codigo, 0)
  const [c] = llamadas
  assert.deepEqual(c.args, ['-c', 'echo $BOTI_TEXTO', 'boticaria', 'uno'])
  assert.equal(c.opciones.timeoutMs, 5000)
  assert.equal(c.opciones.entorno.BOTI_TEXTO, 'hola')
  assert.notEqual(c.opciones.entorno.CLAVE_IA, 'secreta')
  assert.equal(c.opciones.entorno.boti_x, undefined)
})

prueba('correrTermux: timeout da mensaje y comando vacío da error', async () => {
  const cortado = async () => { throw Object.assign(new Error('x'), { tiempo: true }) }
  await assert.rejects(correrTermux({ comando: 'sleep 9', segundos: 5, ejecutar: cortado }), { message: 'El comando tardó más de 5 s y se cortó.' })
  await assert.rejects(correrTermux({ comando: '   ' }), { message: 'El comando está vacío.' })
})

// -- consultarSQL --

prueba('consultarSQL: nombre de base inválido y base inexistente en solo lectura', async () => {
  await assert.rejects(consultarSQL({ dir: dirPrueba, base: '../x', consulta: 'select 1' }), {
    message: 'El nombre de la base solo puede tener letras, números, - y _ (hasta 40).',
  })
  const r = await consultarSQL({ dir: dirPrueba, base: 'nada', consulta: 'select 1', soloLectura: true })
  assert.equal(r.aviso, 'La base todavía no existe (en la prueba no se crea).')
  assert.equal(r.cantidad, 0)
  assert.equal(existsSync(join(dirPrueba, 'bases', 'nada.db')), false)
})

prueba('SQLite: crear, insertar con parámetros, consultar, solo lectura y errores', async () => {
  try {
    await import('node:sqlite')
  } catch {
    console.log(`salteada - SQLite (este Node no lo trae)`)
    return SALTEADA
  }
  const base = 'notas'
  const creada = await consultarSQL({
    dir: dirPrueba, base,
    consulta: 'CREATE TABLE notas (id INTEGER PRIMARY KEY, texto TEXT); INSERT INTO notas (texto) VALUES (\'a\')',
  })
  assert.equal(creada.aviso, '')
  const insertada = await consultarSQL({ dir: dirPrueba, base, consulta: 'INSERT INTO notas (texto) VALUES (?)', parametros: ['hola'] })
  assert.equal(insertada.id, 2)
  assert.equal(insertada.cambios, 1)
  const select = await consultarSQL({ dir: dirPrueba, base, consulta: 'SELECT texto FROM notas WHERE id = ?', parametros: ['2'] })
  assert.deepEqual(select.filas, [{ texto: 'hola' }])
  assert.deepEqual(select.columnas, ['texto'])
  assert.equal(select.cantidad, 1)
  JSON.stringify(select)
  const escritura = await consultarSQL({
    dir: dirPrueba, base, consulta: 'INSERT INTO notas (texto) VALUES (?)', parametros: ['x'], soloLectura: true,
  })
  assert.equal(escritura.aviso, 'En la prueba la base se abre solo para leer: esta consulta no se aplicó.')
  await assert.rejects(consultarSQL({ dir: dirPrueba, base, consulta: 'SELECT * FROM no_existe' }), (e) => e.message.startsWith('SQLite: '))
  await assert.rejects(
    consultarSQL({ dir: dirPrueba, base, consulta: 'SELECT * FROM notas WHERE texto = "hola"' }),
    (e) => e.message.includes('comillas simples'),
  )
  return undefined
})

// ---------- correr ----------

let pasaron = 0
let salteadas = 0
for (const [nombre, fn] of pruebas) {
  try {
    const resultado = await fn()
    if (resultado === SALTEADA) {
      salteadas++
      continue
    }
    pasaron++
    console.log(`ok - ${nombre}`)
  } catch (e) {
    process.exitCode = 1
    console.log(`FALLA - ${nombre}\n  ${e.message}`)
  }
}
rmSync(dirPrueba, { recursive: true, force: true })
const total = pruebas.length - salteadas
const extra = salteadas ? ` (${salteadas} salteada)` : ''
if (pasaron === total) console.log(`OK: ${pasaron} de ${total} pruebas pasaron${extra}`)
else console.log(`FALLARON ${total - pasaron} de ${total} pruebas${extra}`)
