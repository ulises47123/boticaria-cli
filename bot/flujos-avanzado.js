// Utilidades de los flujos avanzados (modo desarrollador): datos del texto, IA, base SQLite, descargas y Termux.
// Es un módulo SIN WhatsApp: el motor (bot/flujos.js) lo llama y le pasa lo que necesita.
// Todo lo que sale a internet o corre un programa pasa por acá, con tope de tiempo y de tamaño.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { lookup } from 'node:dns/promises'
import { open } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { PROVEEDORES_IA } from './flujos-tipos.js'

const MB = 1024 * 1024
const UA_BOTICARIA = 'Mozilla/5.0 (Linux; Android 14) boticaria'
const ENTREGAS = ['video', 'audio', 'texto', 'txt', 'ambos', 'nada']
const PATRON_SIN_SOPORTE = /Unsupported URL|No video formats|Unable to extract|is not a valid URL|no suitable/i
const PUNTUACION_FINAL = '.,;:!?)]}»"\''
const RE_ENLACE = /https?:\/\/[^\s<>"'`]+|\bwww\.[^\s<>"'`]+/gi
const RE_CORREO = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g
const RE_ETIQUETA = /#([\p{L}\p{N}_]{1,50})/gu
const RE_MENCION = /@(\d{6,15})\b/g
const RE_NUMERO = /-?\d+(?:[.,]\d+)?/g
const ENTIDADES = { lt: '<', gt: '>', quot: '"', amp: '&', nbsp: ' ' }
const MSG_INTERNA = 'Ese enlace apunta a una red interna: no se baja.'
const MAX_SALTOS = 5

const cadena = (x) => (typeof x === 'string' ? x : '')
const recortar = (s, max) => String(s).slice(0, max)
const pad2 = (n) => String(n).padStart(2, '0')
const ultimaLinea = (t) => cadena(t).split('\n').map((l) => l.trim()).filter(Boolean).pop() || ''

// ---------- procesos ----------

/** Corre un programa sin shell: junta stdout y stderr (cortados), y lo mata si tarda demasiado. */
export function ejecutarProceso(programa, args, { timeoutMs = 60000, entorno = null, cwd, maxSalida = 1024 * 1024 } = {}) {
  return new Promise((resolver, rechazar) => {
    let hijo
    try {
      hijo = spawn(programa, args, { cwd, env: entorno || process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (e) {
      rechazar(e)
      return
    }
    let salida = ''
    let errores = ''
    let listo = false
    const reloj = setTimeout(() => {
      if (listo) return
      listo = true
      hijo.kill('SIGKILL')
      const e = new Error('Tardó demasiado y se cortó.')
      e.tiempo = true
      rechazar(e)
    }, timeoutMs)
    const acumular = (actual, trozo) => (actual.length >= maxSalida ? actual : (actual + trozo).slice(0, maxSalida))
    hijo.stdout.setEncoding('utf8')
    hijo.stderr.setEncoding('utf8')
    hijo.stdout.on('data', (t) => { salida = acumular(salida, t) })
    hijo.stderr.on('data', (t) => { errores = acumular(errores, t) })
    hijo.on('error', (e) => {
      if (listo) return
      listo = true
      clearTimeout(reloj)
      rechazar(e)
    })
    hijo.on('close', (codigo) => {
      if (listo) return
      listo = true
      clearTimeout(reloj)
      resolver({ codigo, stdout: salida, stderr: errores })
    })
  })
}

// ---------- datos del texto ----------

/** Saca enlaces, correos, #etiquetas, @menciones y números de un texto (lo que escribe alguien en el chat). */
export function extraerDatos(texto) {
  const original = typeof texto === 'string' ? texto : ''
  const enlaces = []
  for (const m of original.matchAll(RE_ENLACE)) {
    let u = m[0]
    if (/^www\./i.test(u)) u = `https://${u}`
    while (u && PUNTUACION_FINAL.includes(u.slice(-1))) u = u.slice(0, -1)
    if (!/^https?:\/\/./i.test(u)) continue
    if (!enlaces.includes(u) && enlaces.length < 20) enlaces.push(u)
  }
  const sinEnlaces = original.replace(RE_ENLACE, ' ')
  const emails = [...sinEnlaces.matchAll(RE_CORREO)].map((m) => m[0]).slice(0, 20)
  const sinCorreos = sinEnlaces.replace(RE_CORREO, ' ')
  const etiquetas = []
  const vistas = new Set()
  for (const m of sinCorreos.matchAll(RE_ETIQUETA)) {
    const clave = m[1].toLowerCase()
    if (vistas.has(clave) || etiquetas.length >= 20) continue
    vistas.add(clave)
    etiquetas.push(m[1])
  }
  const menciones = [...sinCorreos.matchAll(RE_MENCION)].map((m) => m[1]).slice(0, 20)
  const sinMenciones = sinCorreos.replace(RE_MENCION, ' ')
  const numeros = [...sinMenciones.matchAll(RE_NUMERO)].map((m) => m[0]).slice(0, 20)
  return {
    enlaces, enlace: enlaces[0] || '',
    etiquetas, etiqueta: etiquetas[0] || '',
    menciones, mencion: menciones[0] || '',
    numeros, numero_hallado: numeros[0] || '',
    emails, email: emails[0] || '',
  }
}

/** true si la dirección apunta a esta misma máquina o a la red de casa/del operador (no se baja nada de ahí). */
export function esRedInterna(url) {
  let host
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return true
  }
  const sinCorchetes = host.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true
  if (host === '0.0.0.0' || sinCorchetes === '::1' || sinCorchetes === '::') return true
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return true
  if (sinCorchetes.includes(':') && /^(fc|fd|fe80|::ffff:)/.test(sinCorchetes)) return true
  return false
}

/**
 * Además del nombre, mira a qué IP apunta el dominio (un dominio público puede apuntar a 127.0.0.1).
 * Con un fetch de prueba (no el de verdad) no se consulta el DNS.
 */
async function chequearDestino(url, fetchImpl) {
  if (esRedInterna(url)) throw new Error(MSG_INTERNA)
  if (fetchImpl !== globalThis.fetch) return
  const host = new URL(url).hostname.replace(/^[|]$/g, '')
  if (/^[d.]+$/.test(host) || host.includes(':')) return // una IP escrita ya se revisó arriba
  let direcciones
  try {
    direcciones = await lookup(host, { all: true })
  } catch {
    throw new Error('No encontré esa página (el dominio no existe).')
  }
  for (const { address, family } of direcciones) {
    if (esRedInterna(family === 6 ? `http://[${address}]/` : `http://${address}/`)) throw new Error(MSG_INTERNA)
  }
}

/** fetch que sigue las redirecciones a mano, revisando cada destino. Devuelve la respuesta y la dirección final. */
async function pedirSeguro(url, opciones, fetchImpl) {
  let actual = url
  for (let salto = 0; salto <= MAX_SALTOS; salto++) {
    await chequearDestino(actual, fetchImpl)
    const respuesta = await fetchImpl(actual, { ...opciones, redirect: 'manual' })
    const destino = respuesta.status >= 300 && respuesta.status < 400 ? respuesta.headers?.get?.('location') : null
    if (!destino) return { respuesta, url: actual }
    descartar(respuesta)
    actual = new URL(destino, actual).href
    if (!/^https?:/i.test(actual)) throw new Error('El enlace redirige a algo que no es una página.')
  }
  throw new Error('El enlace redirige demasiadas veces.')
}

/** Lee el cuerpo como texto sin pasarse de «tope» bytes (lo que sobra no se lee). */
async function textoConTope(respuesta, tope) {
  if (!respuesta.body?.getReader) return (await respuesta.text()).slice(0, tope)
  const lector = respuesta.body.getReader()
  const partes = []
  let total = 0
  for (;;) {
    const { done, value } = await lector.read()
    if (done) break
    partes.push(value)
    total += value.byteLength
    if (total >= tope) {
      await lector.cancel().catch(() => {})
      break
    }
  }
  return Buffer.concat(partes.map((p) => Buffer.from(p))).toString('utf8').slice(0, tope)
}

// ---------- IA ----------

function mensajeDeError(txt) {
  let json = null
  try {
    json = JSON.parse(txt)
  } catch {
    return txt.trim()
  }
  if (typeof json?.error?.message === 'string') return json.error.message
  if (typeof json?.message === 'string') return json.message
  if (typeof json?.error === 'string') return json.error
  return txt.trim()
}

/** Pregunta a una IA compatible con OpenAI. La clave nunca aparece en los mensajes de error. */
export async function preguntarIA({ proveedor, modelo = '', url = '', clave = '', sistema = '', mensajes = [], fetchImpl = globalThis.fetch, timeoutMs = 60000 } = {}) {
  const p = Object.hasOwn(PROVEEDORES_IA, proveedor) ? PROVEEDORES_IA[proveedor] : null
  if (!p) throw new Error('Esa IA no se conoce.')
  const llave = cadena(clave).trim()
  const sinLlave = (msg) => (llave ? String(msg).split(llave).join('***') : String(msg))

  const pedir = async () => {
    const base = proveedor === 'personalizado' ? cadena(url).trim()
      : proveedor === 'ollama' ? (cadena(url).trim() || p.base)
        : p.base
    try {
      const u = new URL(base)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocolo')
    } catch {
      throw new Error('La dirección de la API no es válida.')
    }
    let destino = base.replace(/\/+$/, '')
    if (!destino.endsWith('/chat/completions')) destino += '/chat/completions'

    if (p.clave && !llave) throw new Error(`Falta la clave de ${p.nombre}. Cargala en «Claves de IA» del editor o en Termux con: boticaria desarrollador claves`)

    const model = cadena(modelo).trim() || p.modelo
    if (!model) throw new Error('Poné el nombre del modelo.')

    const sis = cadena(sistema)
    const cuerpo = {
      model,
      messages: [...(sis.trim() ? [{ role: 'system', content: sis }] : []), ...(Array.isArray(mensajes) ? mensajes : [])],
    }
    const cabeceras = { 'content-type': 'application/json' }
    if (llave) cabeceras.authorization = `Bearer ${llave}`
    if (proveedor === 'openrouter') {
      cabeceras['HTTP-Referer'] = 'https://github.com/ulises47123/boticaria-cli'
      cabeceras['X-Title'] = 'la boticaria'
    }

    const ctrl = new AbortController()
    let tiempo = false
    const reloj = setTimeout(() => { tiempo = true; ctrl.abort() }, timeoutMs)
    try {
      let crudo
      let respuesta
      try {
        respuesta = await fetchImpl(destino, { method: 'POST', headers: cabeceras, body: JSON.stringify(cuerpo), signal: ctrl.signal })
        crudo = await respuesta.text()
      } catch (e) {
        if (tiempo) throw new Error(`${p.nombre} tardó demasiado en contestar.`)
        throw new Error(`No pude conectarme con ${p.nombre}: ${e?.message ?? e}`)
      }
      const ok = respuesta.ok ?? (respuesta.status >= 200 && respuesta.status < 300)
      if (!ok) {
        const estado = respuesta.status
        if (estado === 401 || estado === 403) throw new Error(`La clave de ${p.nombre} no sirve (o no tiene permiso para ese modelo).`)
        if (estado === 429) throw new Error(`${p.nombre} dice que hiciste demasiados pedidos o se terminó el saldo. Probá más tarde.`)
        if (estado === 404) throw new Error(`${p.nombre} no encuentra el modelo «${model}».`)
        throw new Error(`${p.nombre} contestó ${estado}: ${recortar(mensajeDeError(recortar(crudo, 2000)), 200)}`)
      }
      let json = null
      try {
        json = JSON.parse(crudo)
      } catch {
        json = null
      }
      const contenido = json?.choices?.[0]?.message?.content
      let texto = ''
      if (typeof contenido === 'string') texto = contenido
      else if (Array.isArray(contenido)) texto = contenido.map((x) => (typeof x?.text === 'string' ? x.text : '')).join('')
      texto = texto.trim()
      if (!texto) throw new Error(`${p.nombre} no devolvió texto.`)
      return { texto, modelo: model }
    } finally {
      clearTimeout(reloj)
    }
  }

  try {
    return await pedir()
  } catch (e) {
    throw new Error(sinLlave(e?.message ?? e))
  }
}

// ---------- descargas: ayudas ----------

const mimeDe = (r) => (r?.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase()

function descartar(respuesta) {
  try {
    respuesta.body?.cancel()?.catch?.(() => {})
  } catch {
    // nada que hacer: la respuesta ya no sirve
  }
}

function formatearDuracion(seg) {
  const s = Math.floor(seg)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h ? `${h}:${pad2(m)}:${pad2(r)}` : `${m}:${pad2(r)}`
}

const slugDe = (t) => cadena(t).replace(/[^\p{L}\p{N}\s_-]+/gu, ' ').trim().replace(/\s+/g, '_').slice(0, 60) || 'descarga'

function nombreSeguro(s) {
  return s.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^\.+/, '').slice(0, 80) || 'archivo'
}

function nombreDeUrl(url) {
  try {
    const ultimo = new URL(url).pathname.split('/').filter(Boolean).pop() || ''
    return decodeURIComponent(ultimo)
  } catch {
    return ''
  }
}

function extensionDeMime(mime) {
  const mapa = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
    'video/mp4': '.mp4', 'video/webm': '.webm', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/ogg': '.ogg',
  }
  return mapa[mime] || ''
}

const tipoPorMime = (mime) => {
  if (mime.startsWith('image/')) return 'imagen'
  if (mime === 'video/mp4') return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return 'documento'
}

function tipoPorExtension(ext) {
  if (ext === 'mp4') return { tipo: 'video', mimetype: 'video/mp4' }
  if (ext === 'mp3') return { tipo: 'audio', mimetype: 'audio/mpeg' }
  if (ext === 'm4a') return { tipo: 'audio', mimetype: 'audio/mp4' }
  if (ext === 'ogg' || ext === 'opus') return { tipo: 'audio', mimetype: 'audio/ogg' }
  return { tipo: 'documento', mimetype: 'application/octet-stream' }
}

function nuevaCarpeta(dir) {
  const carpeta = join(dir, 'descargas', `${Date.now()}-${randomBytes(3).toString('hex')}`)
  mkdirSync(carpeta, { recursive: true })
  return carpeta
}

/** Escribe el cuerpo de la respuesta en un archivo, cortando apenas pase el tope. */
async function guardarCuerpo(respuesta, ruta, maxMB) {
  const tope = maxMB * MB
  const largo = Number(respuesta.headers?.get?.('content-length') || 0)
  if (largo > tope) {
    descartar(respuesta)
    throw new Error(`El archivo pasa los ${maxMB} MB.`)
  }
  if (!respuesta.body) throw new Error('El enlace no devolvió ningún archivo.')
  const lector = respuesta.body.getReader()
  const fh = await open(ruta, 'w')
  let total = 0
  let terminado = false
  try {
    for (;;) {
      const { done, value } = await lector.read()
      if (done) break
      total += value.byteLength
      if (total > tope) throw new Error(`El archivo pasa los ${maxMB} MB.`)
      await fh.write(value)
    }
    terminado = true
  } finally {
    await fh.close()
    if (!terminado) {
      await lector.cancel().catch(() => {})
      rmSync(ruta, { force: true })
    }
  }
}

/** Baja un archivo directo (una URL que ya es el archivo). Si ya llegó una respuesta abierta, la usa. */
async function bajarDirecto({ url, carpeta, maxMB, fetchImpl, respuesta = null, tipoFijo = 'auto' }) {
  let r = respuesta
  if (!r) {
    try {
      ;({ respuesta: r } = await pedirSeguro(url, { headers: { 'user-agent': UA_BOTICARIA } }, fetchImpl))
    } catch (e) {
      if (e?.message === MSG_INTERNA) throw e
      throw new Error(`No se pudo bajar: ${e?.message ?? e}`)
    }
    if (!r.ok) {
      descartar(r)
      throw new Error(`No se pudo bajar: el enlace contestó ${r.status}.`)
    }
  }
  const mime = mimeDe(r)
  let base = nombreDeUrl(url) || 'archivo'
  if (!extname(base)) base += extensionDeMime(mime)
  const nombre = nombreSeguro(base)
  const ruta = join(carpeta, nombre)
  await guardarCuerpo(r, ruta, maxMB)
  const tipo = tipoFijo !== 'auto' ? tipoFijo : tipoPorMime(mime)
  return { ruta, tipo, nombre, mimetype: mime || 'application/octet-stream' }
}

// ---------- descargas: yt-dlp ----------

function datosDeYtDlp(salida, enlace) {
  let json
  try {
    json = JSON.parse(salida)
  } catch {
    throw new Error('yt-dlp no devolvió datos legibles.')
  }
  let info = json
  if (json?._type === 'playlist') {
    info = Array.isArray(json.entries) ? json.entries[0] : null
    if (!info) throw new Error('La búsqueda no encontró nada.')
  }
  const duracion = Number(info.duration)
  return {
    titulo: cadena(info.title),
    autor: cadena(info.uploader) || cadena(info.channel),
    duracion: Number.isFinite(duracion) && duracion > 0 ? formatearDuracion(duracion) : '',
    url: cadena(info.webpage_url) || cadena(info.original_url) || enlace || '',
    descripcion: recortar(cadena(info.description), 3000),
    fuente: 'yt-dlp',
    aviso: '',
  }
}

async function hayFfmpeg(ejecutar) {
  try {
    const r = await ejecutar('ffmpeg', ['-version'], { timeoutMs: 10000 })
    return r?.codigo === 0
  } catch {
    return false
  }
}

async function bajarConYtDlp({ ejecutar, carpeta, url, audio, calidad, maxMB, nombre }) {
  const ffmpeg = await hayFfmpeg(ejecutar)
  const altoMax = calidad === 'baja' ? 480 : calidad === 'alta' ? null : 720
  let formato
  if (audio) {
    formato = ffmpeg ? ['-f', 'ba/b', '-x', '--audio-format', 'mp3'] : ['-f', 'ba[ext=m4a]/ba/b']
  } else if (ffmpeg) {
    formato = [
      '-f', altoMax ? `bv*[height<=${altoMax}][ext=mp4]+ba[ext=m4a]/b[height<=${altoMax}][ext=mp4]/b[height<=${altoMax}]/b` : 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b',
      '--merge-output-format', 'mp4',
    ]
  } else {
    formato = ['-f', altoMax ? `b[height<=${altoMax}][ext=mp4]/b[height<=${altoMax}]/b` : 'b[ext=mp4]/b']
  }
  const args = [
    '--no-playlist', '--no-warnings', '--no-progress',
    '--max-filesize', `${maxMB}M`,
    '-o', join(carpeta, 'bajada.%(ext)s'),
    '--print', 'after_move:filepath',
    ...formato,
    '--',
    url,
  ]
  const noSePudo = `No se pudo bajar: pasa los ${maxMB} MB o no hay un formato que sirva.`
  let r
  try {
    r = await ejecutar('yt-dlp', args, { timeoutMs: 600000 })
  } catch (e) {
    if (e?.code === 'ENOENT') throw new Error('Falta yt-dlp. En Termux: pkg install yt-dlp')
    if (e?.tiempo) throw new Error('No se pudo bajar: tardó demasiado y se cortó.')
    throw e
  }
  if (r.codigo !== 0) throw new Error(`No se pudo bajar: ${recortar(ultimaLinea(r.stderr), 300)}`)

  const esArchivo = (p) => {
    try {
      return Boolean(p) && statSync(p).isFile()
    } catch {
      return false
    }
  }
  let ruta = ultimaLinea(r.stdout)
  if (!esArchivo(ruta)) {
    ruta = readdirSync(carpeta)
      .filter((f) => !/\.(txt|part)$/i.test(f))
      .map((f) => join(carpeta, f))
      .find(esArchivo) || ''
  }
  if (!esArchivo(ruta)) throw new Error(noSePudo)
  if (statSync(ruta).size > maxMB * MB) {
    rmSync(ruta, { force: true })
    throw new Error(noSePudo)
  }
  const ext = extname(ruta).slice(1).toLowerCase()
  return { ruta, ...tipoPorExtension(ext), nombre: `${nombre}${extname(ruta)}` }
}

// ---------- descargas: página ----------

const ENTIDAD_RE = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi

/** Decodifica las entidades básicas en una sola pasada (así «&amp;lt;» queda como «&lt;»). */
function decodificar(s) {
  return String(s).replace(ENTIDAD_RE, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
    }
    const clave = e.toLowerCase()
    return Object.hasOwn(ENTIDADES, clave) ? ENTIDADES[clave] : m
  })
}

const textoPlano = (s) => decodificar(String(s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

function atributo(tag, nombre) {
  const m = tag.match(new RegExp(`\\s${nombre}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'))
  return m ? decodificar(m[1] ?? m[2] ?? m[3] ?? '') : ''
}

function resolverMedio(valor, base) {
  if (!valor) return ''
  try {
    const href = new URL(valor, base).href
    return /^https?:/i.test(href) ? href : ''
  } catch {
    return ''
  }
}

function parsearPagina(html, base, url) {
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0])
  const meta = (nombre) => {
    for (const t of metas) {
      const clave = (atributo(t, 'property') || atributo(t, 'name')).toLowerCase()
      const valor = atributo(t, 'content').trim()
      if (clave === nombre && valor) return valor
    }
    return ''
  }
  const primero = (...valores) => valores.find(Boolean) || ''
  const tituloTag = textoPlano(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '')
  const titulo = primero(meta('og:title'), tituloTag)
  const descMeta = primero(meta('og:description'), meta('description'))
  const cuerpo = textoPlano(html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' '))
  const todo = [descMeta, cuerpo].filter(Boolean).join('\n\n')
  const videoMeta = primero(...['og:video:secure_url', 'og:video:url', 'og:video', 'twitter:player:stream'].map(meta))
  const videoTag = html.match(/<(?:video|source)\b[^>]*\ssrc\s*=\s*["']?([^"'\s>]+)/i)
  const audioMeta = primero(...['og:audio:secure_url', 'og:audio:url', 'og:audio'].map(meta))
  const audioTag = html.match(/<audio\b[^>]*\ssrc\s*=\s*["']?([^"'\s>]+)/i)
  return {
    tipo: 'html',
    datos: { titulo, autor: '', duracion: '', url, descripcion: recortar(todo, 3000), fuente: 'pagina', aviso: '' },
    descripcionArchivo: recortar(todo, 20000),
    videoUrl: resolverMedio(videoMeta || decodificar(videoTag?.[1] || ''), base),
    audioUrl: resolverMedio(audioMeta || decodificar(audioTag?.[1] || ''), base),
  }
}

/** Abre la dirección: si es un archivo lo deja abierto para bajarlo; si es una página la lee. */
async function leerPagina(url, fetchImpl) {
  const ctrl = new AbortController()
  let tiempo = false
  const reloj = setTimeout(() => { tiempo = true; ctrl.abort() }, 20000)
  try {
    let respuesta
    let final = url
    try {
      ;({ respuesta, url: final } = await pedirSeguro(url, { headers: { 'user-agent': UA_BOTICARIA }, signal: ctrl.signal }, fetchImpl))
    } catch (e) {
      if (e?.message === MSG_INTERNA || /redirige/.test(e?.message || '')) throw e
      throw new Error(tiempo ? 'La página tardó demasiado en contestar.' : 'No pude abrir ese enlace.')
    }
    if (!respuesta.ok) {
      descartar(respuesta)
      throw new Error(`No pude abrir ese enlace (contestó ${respuesta.status}).`)
    }
    const mime = mimeDe(respuesta)
    if (/^(video|audio|image)\//.test(mime)) {
      clearTimeout(reloj)
      return {
        tipo: 'media',
        respuesta,
        datos: { titulo: nombreDeUrl(url), autor: '', duracion: '', url, descripcion: '', fuente: 'directo', aviso: '' },
        descripcionArchivo: '',
      }
    }
    if (mime !== 'text/html') {
      descartar(respuesta)
      throw new Error('Ese enlace no es un video ni una página.')
    }
    let html
    try {
      html = await textoConTope(respuesta, 2 * MB)
    } catch {
      throw new Error(tiempo ? 'La página tardó demasiado en contestar.' : 'No pude leer la página.')
    }
    return parsearPagina(html, final, url)
  } finally {
    clearTimeout(reloj)
  }
}

// ---------- descargar un enlace (la función principal) ----------

/** Lee un enlace (video, audio o página) y arma los datos, el texto y los archivos para mandar. */
export async function descargarEnlace({ dir, texto, entregar = 'video', calidad = 'media', buscar = false, maxMB = 50, soloDatos = false, ejecutar = ejecutarProceso, fetchImpl = globalThis.fetch } = {}) {
  limpiarDescargas(dir)
  const entrega = ENTREGAS.includes(entregar) ? entregar : 'video'
  const { enlace, etiquetas } = extraerDatos(texto)
  let objetivo
  if (enlace) {
    await chequearDestino(enlace, fetchImpl)
    objetivo = enlace
  } else if (buscar) {
    const consulta = (etiquetas.length ? etiquetas.join(' ') : cadena(texto).trim().replace(/^[\/!.]\S*/, '').trim()).slice(0, 200).trim()
    if (!consulta) throw new Error('No hay nada para buscar.')
    objetivo = `ytsearch1:${consulta}`
  } else {
    throw new Error('No encontré ningún enlace en el mensaje.')
  }

  const quiereTxt = entrega === 'txt' || entrega === 'ambos'
  const quiereMedio = !soloDatos && (entrega === 'video' || entrega === 'ambos' || entrega === 'audio')
  let carpeta = null
  const obtenerCarpeta = () => {
    carpeta ??= nuevaCarpeta(dir)
    return carpeta
  }

  let r
  try {
    r = await ejecutar('yt-dlp', ['--no-playlist', '--no-warnings', '--dump-single-json', '--skip-download', '--', objetivo], { timeoutMs: 60000 })
  } catch (e) {
    if (e?.code === 'ENOENT') throw new Error('Falta yt-dlp. En Termux: pkg install yt-dlp')
    if (e?.tiempo) throw new Error('yt-dlp tardó demasiado y se cortó.')
    throw e
  }

  let datos
  let descripcion = ''
  let pagina = null
  if (r.codigo === 0) {
    datos = datosDeYtDlp(r.stdout, enlace)
    descripcion = datos.descripcion
  } else if (enlace && PATRON_SIN_SOPORTE.test(cadena(r.stderr))) {
    pagina = await leerPagina(enlace, fetchImpl)
    datos = pagina.datos
    descripcion = pagina.descripcionArchivo
  } else {
    throw new Error(`yt-dlp no pudo leer el enlace: ${recortar(ultimaLinea(r.stderr), 300)}`)
  }

  const slug = slugDe(datos.titulo)
  const armar = (desc) => [[datos.titulo, datos.autor, datos.url].filter(Boolean).join('\n'), desc].filter(Boolean).join('\n\n')
  const restoTexto = [[datos.autor, datos.url].filter(Boolean).join('\n'), datos.descripcion].filter(Boolean).join('\n\n')
  const mensaje = [datos.titulo ? `*${datos.titulo}*` : '', restoTexto].filter(Boolean).join('\n').slice(0, 3500)

  let archivoTxt = null
  let archivoMedio = null
  let aviso = ''
  try {
    if (quiereTxt) {
      const ruta = join(obtenerCarpeta(), `${slug}.txt`)
      writeFileSync(ruta, armar(descripcion), 'utf8')
      archivoTxt = { ruta, tipo: 'documento', nombre: `${slug}.txt`, mimetype: 'text/plain' }
    }
    if (pagina?.tipo === 'media' && !quiereMedio) descartar(pagina.respuesta)
    if (quiereMedio) {
      if (pagina?.tipo === 'media') {
        archivoMedio = await bajarDirecto({ url: enlace, carpeta: obtenerCarpeta(), maxMB, fetchImpl, respuesta: pagina.respuesta })
      } else if (pagina) {
        const url = entrega === 'audio' ? pagina.audioUrl : pagina.videoUrl
        if (url) {
          archivoMedio = await bajarDirecto({ url, carpeta: obtenerCarpeta(), maxMB, fetchImpl })
        } else if (entrega === 'ambos') {
          aviso = 'La página no tiene video: va solo el texto.'
        } else {
          throw new Error(entrega === 'audio' ? 'En esa página no encontré ningún audio.' : 'En esa página no encontré ningún video.')
        }
      } else {
        archivoMedio = await bajarConYtDlp({ ejecutar, carpeta: obtenerCarpeta(), url: datos.url, audio: entrega === 'audio', calidad, maxMB, nombre: slug })
      }
    }
  } catch (e) {
    borrarArchivos([archivoMedio, archivoTxt].filter(Boolean))
    throw e
  }

  datos.aviso = aviso
  const archivos = [archivoMedio, archivoTxt].filter(Boolean)
  return { datos, archivos, texto: entrega === 'texto' ? mensaje : '' }
}

// ---------- bajar un archivo directo ----------

/** Baja una dirección que ya es el archivo (imagen, video, audio o documento). */
export async function bajarArchivo({ dir, url, tipo = 'auto', maxMB = 50, fetchImpl = globalThis.fetch } = {}) {
  const enlace = cadena(url).trim()
  if (!/^https?:\/\//i.test(enlace)) throw new Error('La dirección tiene que empezar con http:// o https://')
  await chequearDestino(enlace, fetchImpl)
  const carpeta = nuevaCarpeta(dir)
  try {
    return await bajarDirecto({ url: enlace, carpeta, maxMB, fetchImpl, tipoFijo: tipo })
  } catch (e) {
    rmSync(carpeta, { recursive: true, force: true })
    throw e
  }
}

// ---------- Termux ----------

/** Corre un comando en la terminal de Termux (o bash/sh) con las variables BOTI_ que se pasen. */
export async function correrTermux({ comando, argumentos = [], entorno = {}, segundos = 20, ejecutar = ejecutarProceso } = {}) {
  const cmd = cadena(comando).trim()
  if (!cmd) throw new Error('El comando está vacío.')
  const prefijo = process.env.PREFIX
  let shell
  if (prefijo && existsSync(`${prefijo}/bin/bash`)) shell = `${prefijo}/bin/bash`
  else shell = process.platform === 'win32' ? 'bash' : '/bin/sh'

  const limpio = {}
  for (const [clave, valor] of Object.entries(entorno || {})) {
    if (!/^BOTI_[A-Z0-9_]+$/.test(clave)) continue
    limpio[clave] = String(valor).replace(/\0/g, '').slice(0, 4000)
  }
  const args = (Array.isArray(argumentos) ? argumentos : []).slice(0, 20).map((a) => String(a).replace(/\0/g, '').slice(0, 4000))

  let r
  try {
    r = await ejecutar(shell, ['-c', cmd, 'boticaria', ...args], { timeoutMs: segundos * 1000, entorno: { ...process.env, ...limpio } })
  } catch (e) {
    if (e?.tiempo) throw new Error(`El comando tardó más de ${segundos} s y se cortó.`)
    if (e?.code === 'ENOENT') throw new Error('No encontré la terminal para correr el comando.')
    throw e
  }
  const partes = [cadena(r.stdout).trimEnd(), cadena(r.stderr).trimEnd()].filter(Boolean).join('\n')
  return { salida: partes.slice(0, 4000).trimEnd(), codigo: r.codigo }
}

// ---------- SQLite ----------

const valorLimpio = (v) => {
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : String(v)
  if (v instanceof Uint8Array) return `[binario ${v.byteLength} bytes]`
  return v
}

const filaLimpia = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, valorLimpio(v)]))

/** Consulta una base SQLite del celu. Los valores van con ? y se pasan como parámetros. */
export async function consultarSQL({ dir, base, consulta, parametros = [], soloLectura = false } = {}) {
  if (typeof base !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(base)) {
    throw new Error('El nombre de la base solo puede tener letras, números, - y _ (hasta 40).')
  }
  const carpeta = join(dir, 'bases')
  const archivo = join(carpeta, `${base}.db`)
  const vacio = (aviso) => ({ filas: [], columnas: [], cantidad: 0, cambios: 0, id: null, cortado: false, aviso })
  if (soloLectura && !existsSync(archivo)) return vacio('La base todavía no existe (en la prueba no se crea).')
  const c = cadena(consulta).trim()
  if (!c) throw new Error('La consulta está vacía.')
  if (!soloLectura) mkdirSync(carpeta, { recursive: true })

  let DatabaseSync
  try {
    ({ DatabaseSync } = await import('node:sqlite'))
  } catch {
    throw new Error('Esta versión de Node no trae SQLite. En Termux: pkg upgrade nodejs-lts (hace falta Node 22.5 o más nuevo).')
  }
  const params = (Array.isArray(parametros) ? parametros : []).map((p) => {
    const s = String(p)
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s
  })
  const esLector = /^\s*(select|with|pragma|values|explain)\b/i.test(c) || /\breturning\b/i.test(c)

  let db = null
  try {
    db = new DatabaseSync(archivo, { readOnly: soloLectura })
    db.exec('PRAGMA busy_timeout = 3000')
    let filas = []
    let cortado = false
    let cambios = 0
    let id = null
    if (params.length === 0 && !esLector) {
      db.exec(c)
      cambios = Number(db.prepare('SELECT changes() AS c').get().c)
    } else if (esLector) {
      const todas = db.prepare(c).all(...params)
      cortado = todas.length > 500
      filas = todas.slice(0, 500).map(filaLimpia)
    } else {
      const r = db.prepare(c).run(...params)
      cambios = Number(r.changes)
      id = Number(r.lastInsertRowid)
    }
    return {
      filas,
      columnas: filas.length ? Object.keys(filas[0]) : [],
      cantidad: filas.length,
      cambios,
      id,
      cortado,
      aviso: '',
    }
  } catch (e) {
    if (soloLectura && /readonly|read-only|attempt to write/i.test(String(e?.message))) {
      return vacio('En la prueba la base se abre solo para leer: esta consulta no se aplicó.')
    }
    const mensaje = String(e?.message ?? e)
    const pista = /no such column/i.test(mensaje) && String(consulta).includes('"')
      ? " (los textos van entre comillas simples: 'así', no entre comillas dobles)"
      : ''
    throw new Error(`SQLite: ${mensaje}${pista}`)
  } finally {
    try {
      db?.close()
    } catch {
      // ya estaba cerrada
    }
  }
}

// ---------- limpieza ----------

/** Borra lo que haya en dir/descargas con más de maxEdadMs de antigüedad. Nunca tira error. */
export function limpiarDescargas(dir, maxEdadMs = 60 * 60 * 1000) {
  try {
    const base = join(dir, 'descargas')
    if (!existsSync(base)) return
    const limite = Date.now() - maxEdadMs
    for (const nombre of readdirSync(base)) {
      const ruta = join(base, nombre)
      try {
        if (statSync(ruta).mtimeMs < limite) rmSync(ruta, { recursive: true, force: true })
      } catch {
        // si no se puede borrar, se deja para la próxima
      }
    }
  } catch {
    // sin carpeta de descargas no hay nada que limpiar
  }
}

/** Borra los archivos de una lista (y su carpeta si queda vacía). Nunca tira error. */
export function borrarArchivos(archivos) {
  for (const a of Array.isArray(archivos) ? archivos : []) {
    try {
      const ruta = a?.ruta
      if (typeof ruta !== 'string') continue
      rmSync(ruta, { force: true })
      const carpetaDelArchivo = dirname(ruta)
      if (readdirSync(carpetaDelArchivo).length === 0) rmdirSync(carpetaDelArchivo)
    } catch {
      // ya no estaba o no se pudo: se sigue con el resto
    }
  }
}
