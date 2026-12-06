// Panel de control por web: sirve panel/ y reenvía /api/* al guardián del bot (127.0.0.1:8766).
// Uso: node web/servidor.mjs [--red]
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const PANEL = path.join(RAIZ, 'panel')
const DATOS = process.env.BOTICARIA_DATOS || path.join(os.homedir(), '.laboticaria')
const PUERTO_GUARDIAN = Number(process.env.BOTICARIA_PUERTO) || 8766
const PUERTO = Number(process.env.BOTICARIA_WEB_PUERTO) || 8780
const RED = process.argv.includes('--red')
const ARCHIVO_WEB = path.join(DATOS, 'web.json')
const ARCHIVO_CLAVE = path.join(DATOS, 'clave')
const MEGA = 1024 * 1024

const TOKEN = crypto.randomBytes(16).toString('hex')

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
}

const CSP = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"

const SEGURIDAD = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
}

// Límites de cuerpo: los del guardián más un megabyte de margen.
function limiteDe(clave) {
  if (clave === 'POST /importar/revisar') return 32 * MEGA + MEGA + MEGA
  if (['POST /medios', 'POST /vista-previa', 'PUT /config', 'PUT /flujos', 'POST /flujos/probar'].includes(clave)) return 8 * MEGA + MEGA
  return 64 * 1024 + MEGA
}

function enviarJson(respuesta, estado, cuerpo) {
  const texto = JSON.stringify(cuerpo)
  respuesta.writeHead(estado, {
    ...SEGURIDAD,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(texto),
  })
  respuesta.end(texto)
}

function esLocal(direccion) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(direccion)
}

function tokenValido(recibido) {
  // se comparan hashes para que el largo no importe y la comparación sea en tiempo constante
  const a = crypto.createHash('sha256').update(String(recibido)).digest()
  const b = crypto.createHash('sha256').update(TOKEN).digest()
  return crypto.timingSafeEqual(a, b)
}

function claveDelBot() {
  try {
    return fs.readFileSync(ARCHIVO_CLAVE, 'utf8').trim()
  } catch (e) {
    return ''
  }
}

function leerCuerpo(pedido, limite) {
  return new Promise((resolver) => {
    const trozos = []
    let total = 0
    let pasado = false
    pedido.on('data', (trozo) => {
      if (pasado) return
      total += trozo.length
      if (total > limite) {
        pasado = true
        resolver({ demasiado: true })
        return
      }
      trozos.push(trozo)
    })
    pedido.on('end', () => {
      if (!pasado) resolver({ datos: Buffer.concat(trozos) })
    })
    pedido.on('error', () => {
      if (!pasado) resolver({ demasiado: true })
    })
  })
}

// Pasa el pedido al guardián y devuelve su respuesta tal cual.
function reenviar(pedido, respuesta, rutaGuardian, cuerpo) {
  const cabeceras = {
    'x-clave': claveDelBot(),
    'Content-Type': 'application/json',
    'Content-Length': cuerpo.length,
  }
  const salida = http.request({ host: '127.0.0.1', port: PUERTO_GUARDIAN, method: pedido.method, path: rutaGuardian, headers: cabeceras }, (rta) => {
    const trozos = []
    rta.on('data', (t) => trozos.push(t))
    rta.on('end', () => {
      const datos = Buffer.concat(trozos)
      respuesta.writeHead(rta.statusCode, {
        ...SEGURIDAD,
        'Content-Type': rta.headers['content-type'] || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': datos.length,
      })
      respuesta.end(datos)
    })
  })
  salida.on('error', (e) => {
    if (e.code === 'ECONNREFUSED') {
      enviarJson(respuesta, 503, { error: 'apagado', mensaje: 'El bot está apagado. En Termux escribí: boticaria  y elegí Encender.' })
    } else {
      enviarJson(respuesta, 502, { error: 'guardian', mensaje: 'El bot no contestó bien. Mirá Termux para ver el detalle.' })
    }
  })
  salida.end(cuerpo)
}

async function atenderApi(pedido, respuesta, ruta) {
  if (!tokenValido(pedido.headers['x-token'])) {
    return enviarJson(respuesta, 401, { error: 'token', mensaje: 'Abrí el panel con el link que muestra Termux (boticaria → Panel de control).' })
  }
  const direccion = new URL(ruta, 'http://127.0.0.1')
  // se decodifica y se normaliza una sola vez, y al guardián se le manda exactamente esto: así lo que
  // se revisa acá (la consola) es lo mismo que el guardián va a atender
  let camino
  try {
    camino = decodeURIComponent(direccion.pathname).replace(/\/{2,}/g, '/')
  } catch (e) {
    return enviarJson(respuesta, 400, { error: 'ruta', mensaje: 'La dirección no se entiende.' })
  }
  if (camino.includes('/..') || camino.includes('/./')) return enviarJson(respuesta, 400, { error: 'ruta', mensaje: 'La dirección no se entiende.' })
  // la consola ejecuta comandos de Termux: solo desde el mismo celular
  if (RED && camino.toLowerCase().startsWith('/api/consola') && !esLocal(pedido.socket.remoteAddress)) {
    return enviarJson(respuesta, 403, { error: 'afuera', mensaje: 'La consola solo se usa desde el mismo celular.' })
  }
  const rutaGuardian = (camino.slice('/api'.length) || '/') + direccion.search
  const clave = `${pedido.method} ${camino.slice('/api'.length)}`
  const limite = limiteDe(clave)
  const { datos, demasiado } = await leerCuerpo(pedido, limite)
  if (demasiado) {
    respuesta.setHeader('Connection', 'close')
    return enviarJson(respuesta, 413, { error: 'grande', mensaje: 'Eso es demasiado pesado para mandarlo desde el panel.' })
  }
  reenviar(pedido, respuesta, rutaGuardian, datos || Buffer.alloc(0))
}

async function servirArchivo(pedido, respuesta, camino) {
  let nombre
  try {
    nombre = decodeURIComponent(camino === '/' ? '/index.html' : camino)
  } catch (e) {
    return enviarJson(respuesta, 400, { error: 'ruta', mensaje: 'La dirección no se entiende.' })
  }
  const archivo = path.resolve(PANEL, '.' + nombre)
  // nunca salir de panel/, ni servir el simulador de la PC
  if (!archivo.startsWith(PANEL + path.sep) || path.basename(archivo) === 'simulador.js') {
    return enviarJson(respuesta, 404, { error: 'ruta', mensaje: 'Eso no existe.' })
  }
  let datos
  try {
    const info = await fs.promises.stat(archivo)
    if (!info.isFile()) throw new Error('no es archivo')
    datos = await fs.promises.readFile(archivo)
  } catch (e) {
    return enviarJson(respuesta, 404, { error: 'ruta', mensaje: 'Eso no existe.' })
  }
  respuesta.writeHead(200, {
    ...SEGURIDAD,
    'Content-Type': TIPOS[path.extname(archivo).toLowerCase()] || 'application/octet-stream',
    'Content-Length': datos.length,
  })
  respuesta.end(pedido.method === 'HEAD' ? undefined : datos)
}

async function manejar(pedido, respuesta) {
  let url
  try {
    url = new URL(pedido.url, 'http://127.0.0.1')
  } catch (e) {
    return enviarJson(respuesta, 400, { error: 'ruta', mensaje: 'La dirección no se entiende.' })
  }
  try {
    if (url.pathname === '/salud') return enviarJson(respuesta, 200, { ok: true })
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return await atenderApi(pedido, respuesta, pedido.url)
    }
    if (pedido.method !== 'GET' && pedido.method !== 'HEAD') {
      return enviarJson(respuesta, 405, { error: 'metodo', mensaje: 'Eso no se puede hacer acá.' })
    }
    return await servirArchivo(pedido, respuesta, url.pathname)
  } catch (e) {
    console.error('Error atendiendo un pedido:', e)
    if (!respuesta.headersSent) enviarJson(respuesta, 500, { error: 'interno', mensaje: 'El panel tuvo un problema. Mirá Termux para ver el detalle.' })
  }
}

// Si el puerto lo ocupa un panel de la boticaria, lo dice; si no, es otra cosa.
function panelVivo(puerto) {
  return new Promise((resolver) => {
    const pedido = http.get({ host: '127.0.0.1', port: puerto, path: '/salud', timeout: 2000 }, (rta) => {
      const trozos = []
      rta.on('data', (t) => trozos.push(t))
      rta.on('end', () => {
        try {
          resolver(rta.statusCode === 200 && JSON.parse(Buffer.concat(trozos).toString('utf8')).ok === true)
        } catch (e) {
          resolver(false)
        }
      })
    })
    pedido.on('timeout', () => { pedido.destroy(); resolver(false) })
    pedido.on('error', () => resolver(false))
  })
}

function urlsDeRed() {
  const urls = []
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const e of lista || []) {
      const ipv4 = e.family === 'IPv4' || e.family === 4
      if (ipv4 && !e.internal) urls.push(`http://${e.address}:${PUERTO}/#t=${TOKEN}`)
    }
  }
  return urls
}

function borrarWeb() {
  // solo borra el archivo si es de este proceso (no el de un panel que ya estaba encendido)
  try {
    const datos = JSON.parse(fs.readFileSync(ARCHIVO_WEB, 'utf8'))
    if (datos.pid === process.pid) fs.rmSync(ARCHIVO_WEB, { force: true })
  } catch (e) {
    // no había archivo o no se pudo leer: nada que borrar
  }
}

const servidor = http.createServer(manejar)
const host = RED ? '0.0.0.0' : '127.0.0.1'

servidor.on('error', async (e) => {
  if (e.code === 'EADDRINUSE') {
    if (await panelVivo(PUERTO)) {
      console.log('El panel ya estaba encendido.')
      process.exit(0)
    }
    console.error(`El puerto ${PUERTO} lo usa otra cosa. Probá con BOTICARIA_WEB_PUERTO=otro número.`)
    process.exit(1)
  }
  console.error(`No se pudo encender el panel: ${e.message}`)
  process.exit(1)
})

servidor.listen(PUERTO, host, () => {
  const url = `http://127.0.0.1:${PUERTO}/#t=${TOKEN}`
  const urlsRed = RED ? urlsDeRed() : []
  fs.mkdirSync(DATOS, { recursive: true })
  fs.writeFileSync(ARCHIVO_WEB, JSON.stringify({ pid: process.pid, puerto: PUERTO, token: TOKEN, url, urlsRed }, null, 2) + '\n', { mode: 0o600 })
  process.on('exit', borrarWeb)
  process.on('SIGINT', () => process.exit(0))
  process.on('SIGTERM', () => process.exit(0))

  console.log('Panel de control de la boticaria encendido.')
  console.log(`En este celular: ${url}`)
  if (RED) {
    if (urlsRed.length) {
      console.log('Desde otro dispositivo de la misma red (la consola solo funciona acá):')
      for (const u of urlsRed) console.log(`  ${u}`)
    } else {
      console.log('No encontré una red Wi-Fi para mostrar. Conectate a la Wi-Fi y volvé a encender el panel.')
    }
  }
  console.log('Para apagarlo: Ctrl+C.')
})
