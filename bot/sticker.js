// Conversión de imágenes y videos a stickers de WhatsApp (WebP 512x512).
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import ffmpegPath from 'ffmpeg-static'
import sharp from 'sharp'
import webpmux from 'node-webpmux'

const run = promisify(execFile)

export const PACK = { nombre: 'Stickers del bot', autor: 'Bot de Julián' }
const LADO = 512
const MAX_ANIMADO = 1000 * 1024 // WhatsApp rechaza stickers animados de más de ~1 MB
// 15 s, como el bot de stickers (Desktop/bot-stickers): para que entren no se cortan segundos, se
// achica la imagen y se bajan los fps (ver elegirFluido).
const SEGUNDOS_MAX = 15
export const SEGUNDOS_AUDIO_MAX = 12 // probamos 12 s; WhatsApp documenta 10 s, puede recortarlo
const MAX_AUDIO = 100 * 1024

/** Agrega el nombre del paquete y el autor, que WhatsApp muestra al tocar el sticker. */
async function conMetadatos(webp) {
  const json = Buffer.from(
    JSON.stringify({
      'sticker-pack-id': randomUUID(),
      'sticker-pack-name': PACK.nombre,
      'sticker-pack-publisher': PACK.autor,
      emojis: [],
    }),
    'utf8',
  )
  const cabecera = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x16, 0x00, 0x00, 0x00,
  ])
  cabecera.writeUIntLE(json.length, 14, 4)
  const img = new webpmux.Image()
  await img.load(webp)
  img.exif = Buffer.concat([cabecera, json])
  return img.save(null)
}

/** Imagen (jpg, png, webp...) -> sticker estático, sin recortar y con fondo transparente. */
export async function stickerEstatico(buffer) {
  const webp = await sharp(buffer)
    .rotate() // respeta la orientación de la foto
    .resize(LADO, LADO, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 85 })
    .toBuffer()
  return conMetadatos(webp)
}

export const LETRAS_MAX = 300
const MARGEN = 14 // lugar para el borde negro de las letras

/** Texto -> sticker: letras blancas con borde negro sobre fondo transparente, lo más grandes que entren. */
export async function stickerTexto(texto) {
  const limpio = String(texto ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, LETRAS_MAX)
  if (!limpio) throw new Error('No hay texto para poner en el sticker.')
  const seguro = limpio.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const caja = LADO - MARGEN * 2
  // con ancho y alto fijos, sharp elige solo el tamaño de letra más grande que entra en la caja
  const letras = await sharp({
    text: {
      text: `<span foreground="white">${seguro}</span>`,
      font: 'Arial Bold',
      width: caja,
      height: caja,
      align: 'centre',
      wrap: 'word', // no parte las palabras: si una es larga, achica la letra
      rgba: true,
    },
  })
    .extend({ top: MARGEN, bottom: MARGEN, left: MARGEN, right: MARGEN, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
  const { width, height } = await sharp(letras).metadata()
  // el borde es la silueta de las letras, engordada y pintada de negro
  const silueta = await sharp(letras).extractChannel(3).blur(4).threshold(14).blur(0.8).toColourspace('b-w').raw().toBuffer()
  const borde = await sharp({ create: { width, height, channels: 3, background: '#000000' } })
    .joinChannel(silueta, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer()
  const webp = await sharp(borde).composite([{ input: letras }]).webp({ quality: 90 }).toBuffer()
  return conMetadatos(await centrado(webp))
}

/** Deja la imagen en el medio de un cuadrado transparente de 512x512. */
async function centrado(buffer) {
  const { width, height } = await sharp(buffer).metadata()
  if (width === LADO && height === LADO) return buffer
  const izq = Math.floor((LADO - width) / 2)
  const arr = Math.floor((LADO - height) / 2)
  return sharp(buffer)
    .extend({ top: arr, bottom: LADO - height - arr, left: izq, right: LADO - width - izq, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 90 })
    .toBuffer()
}

/** Filtro de ffmpeg de un cuadro: recorte (opcional), fps, escala a lado x lado y transparencia. */
function filtroAnimado(recorte, fps, lado) {
  return `${recorte ? `${recorte},` : ''}fps=${fps},scale=${lado}:${lado}:force_original_aspect_ratio=decrease:flags=lanczos,` +
    `format=rgba,pad=${lado}:${lado}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
}

/** Codifica el video como WebP animado (libwebp, con pérdida) y lo devuelve sin metadatos. */
async function codificarAnimado(entrada, dir, { segundos, inicio = 0, recorte, fps, q, lado, nivel = 4 }) {
  const salida = path.join(dir, `salida-${lado}-${fps}-${q}-${inicio.toFixed(1)}.webp`)
  await run(
    ffmpegPath,
    ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(inicio), '-i', entrada, '-t', String(segundos), '-an',
      '-vf', filtroAnimado(recorte, fps, lado), '-fps_mode', 'passthrough', '-c:v', 'libwebp', '-loop', '0',
      '-q:v', String(q), '-compression_level', String(nivel), '-preset', 'default', '-threads', '4', salida],
    { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
  )
  return readFile(salida)
}

// Método del bot de stickers (Desktop/bot-stickers): el sticker dura todo el video (hasta SEGUNDOS_MAX).
// Para que entre en el límite no se cortan segundos: se mide cuánto pesa un cuadro y se elige el
// tamaño más grande y los fps que entran.
const MUESTRA_SEGUNDOS = 3 // trozo del video que se codifica para estimar el peso total
const LADOS_FLUIDOS = [512, 384, 320, 256, 192]
const FPS_PRUEBA = 10 // las muestras se codifican a 10 fps para medir el peso de un cuadro

/**
 * Elige el sticker más fluido que entra en `maxBytes`: para cada tamaño (512 -> 384 -> 320 -> 256 -> 192)
 * mide cuánto pesa un cuadro (muestras al 15 %, 50 % y 85 % del video) y calcula cuántos fps entran.
 * Se queda con el tamaño más grande que llega a `fpsMin`, y usa ahí todos los fps que entren
 * (hasta `fpsMax`). Así un video corto o liviano sale grande y fluido, y uno largo baja el tamaño
 * antes que trabarse. En 192 px se acepta lo que entre (mínimo 3 fps).
 */
async function elegirFluido(entrada, dir, { segundos, recorte, maxBytes, fpsMin, fpsMax = 30 }) {
  const muestra = Math.min(MUESTRA_SEGUNDOS, segundos)
  const inicios = [0.15, 0.5, 0.85].map((f) => Math.max(0, Math.min(segundos * f - muestra / 2, segundos - muestra)))
  const presupuesto = maxBytes * 0.93 // margen: la versión final no pesa exactamente lo estimado
  const fpsQueEntran = (porCuadro) => Math.floor(presupuesto / (porCuadro * segundos))
  let ref = null // último tamaño medido: { lado, porCuadro }
  for (const lado of LADOS_FLUIDOS) {
    const ultimo = lado === LADOS_FLUIDOS[LADOS_FLUIDOS.length - 1]
    const q = lado >= 384 ? 45 : 40
    // atajo: achicar baja el peso por cuadro MENOS que la superficie, así que si ni con esta cuenta
    // optimista llega a fpsMin, el tamaño seguro no sirve y no hace falta medirlo
    if (ref && !ultimo && fpsQueEntran(ref.porCuadro * (lado / ref.lado) ** 2) < fpsMin) continue
    let bytes = 0
    for (const inicio of inicios) {
      bytes += (await codificarAnimado(entrada, dir, { fps: FPS_PRUEBA, q, lado, segundos: muestra, inicio, recorte, nivel: 2 })).length
    }
    const porCuadro = bytes / (FPS_PRUEBA * muestra * inicios.length)
    ref = { lado, porCuadro }
    let fps = Math.min(fpsMax, fpsQueEntran(porCuadro))
    if (fps < fpsMin && !ultimo) continue
    fps = Math.max(3, fps)
    // la final; si se pasa, se bajan los fps en proporción a lo que sobró (hasta dos veces)
    for (let intento = 0; intento < 3; intento++) {
      const webp = await codificarAnimado(entrada, dir, { segundos, recorte, fps, q, lado })
      if (webp.length <= maxBytes) {
        console.log(`[sticker] ${lado} px, ${fps} fps, calidad ${q}: ${Math.round(webp.length / 1024)} KB, ${segundos.toFixed(1)} s`)
        return webp
      }
      const otro = Math.max(3, Math.floor((fps * maxBytes * 0.95) / webp.length))
      if (otro >= fps) break
      fps = otro
    }
  }
  throw new Error('El video es demasiado pesado para un sticker, probá con uno más corto.')
}

/** fps del video original (para no inventar cuadros repetidos): 30 si no se puede leer. */
async function fpsOriginal(entrada) {
  let info = ''
  try {
    await run(ffmpegPath, ['-hide_banner', '-i', entrada], { windowsHide: true, timeout: 20000 })
  } catch (error) {
    info = String(error?.stderr || '')
  }
  const f = Number(/, (d+(?:.d+)?) fps/.exec(info)?.[1])
  return f > 0 ? Math.round(f) : 30
}

/** Lo mínimo de fps que se le pide a cada duración antes de achicar la imagen: corto = muy fluido. */
function fpsMinimo(segundos) {
  return segundos <= 5.5 ? 24 : segundos <= 10.5 ? 20 : segundos <= 20.5 ? 15 : segundos <= 30.5 ? 12 : 8
}

/** Video o GIF -> sticker animado: dura todo el video (hasta `segundos`); achica imagen y fps para entrar. */
export async function stickerAnimado(buffer, segundos = SEGUNDOS_MAX, recorte = null) {
  // sin recorte indicado, se buscan las barras negras; '' significa "no recortar"
  if (recorte === null) recorte = await barrasNegras(buffer, segundos)
  const dir = await mkdtemp(path.join(tmpdir(), 'stk-'))
  const entrada = path.join(dir, 'entrada')
  try {
    await writeFile(entrada, buffer)
    // lo que dura el video de verdad (no el máximo permitido) y sus fps originales
    const dura = Math.min(segundos, (await duracionDelVideo(entrada)) || segundos)
    const fpsMax = Math.min(30, await fpsOriginal(entrada))
    const webp = await elegirFluido(entrada, dir, { segundos: dura, recorte, maxBytes: MAX_ANIMADO, fpsMin: fpsMinimo(dura), fpsMax })
    return conMetadatos(webp)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function audioDelVideo(buffer) {
  const dir = await mkdtemp(path.join(tmpdir(), 'stk-audio-'))
  const entrada = path.join(dir, 'entrada')
  const salida = path.join(dir, 'audio.ogg')
  try {
    await writeFile(entrada, buffer)
    try {
      await run(
        ffmpegPath,
        ['-y', '-i', entrada, '-vn', '-t', String(SEGUNDOS_AUDIO_MAX), '-c:a', 'libopus', '-b:a', '32k',
          '-ac', '1', '-avoid_negative_ts', 'make_zero', salida],
        { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      )
    } catch {
      throw new Error('El video no tiene audio, o no se pudo convertir.')
    }
    const audio = await readFile(salida)
    if (!audio.length) throw new Error('El video no tiene audio para el sticker.')
    if (audio.length > MAX_AUDIO) throw new Error('El audio del video es demasiado pesado para el sticker.')
    return audio
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const REJILLA = 256 // el video se mira achicado a 256x256: alcanza para ubicar las barras
const OSCURO = 40 // brillo (0 a 255) por debajo del cual un punto cuenta como negro
const LINEA_NEGRA = 0.97 // una fila o columna es barra si casi todos sus puntos son siempre negros
const POSICIONES = [0.05, 0.5, 0.95] // se miran 3 cuadros: al 5 %, al medio y al 95 % del tramo a sticker
const BARRA_ABAJO = 0.04 // la banda negra de abajo tiene que ocupar al menos el 4 % del alto para contar
const VOTOS_PARA_RECORTAR = 2 // hace falta que al menos 2 de los cuadros tengan la barra de abajo

/** Tramo [desde, hasta] de las líneas (filas o columnas) que no son barra; null si todas lo son. */
function tramoSinBarra(n, parteNegra) {
  const tramos = []
  for (let i = 0; i < n; i++) {
    if (parteNegra(i) >= LINEA_NEGRA) continue
    const ultimo = tramos[tramos.length - 1]
    if (ultimo && i - ultimo[1] <= 5) ultimo[1] = i // un corte finito no parte el video en dos
    else tramos.push([i, i])
  }
  if (!tramos.length) return null
  const largo = (t) => t[1] - t[0] + 1
  const principal = Math.max(...tramos.map(largo))
  // Un tramo chico separado por negro es un texto o una marca de agua metidos en la barra: se va.
  // Uno grande es parte del video (por ejemplo dos videos apilados): se conserva todo lo que abarcan.
  const grandes = tramos.filter((t) => largo(t) >= principal * 0.4)
  return [Math.min(...grandes.map((t) => t[0])), Math.max(...grandes.map((t) => t[1]))]
}

/** Filas de una imagen en gris (REJILLA x REJILLA) que no son barra negra. */
function filasSinBarra(gris) {
  return tramoSinBarra(REJILLA, (y) => {
    let n = 0
    for (let x = 0; x < REJILLA; x++) if (gris[y * REJILLA + x] < OSCURO) n++
    return n / REJILLA
  })
}

/** Filtro crop=... para una imagen en gris, o '' si no hay barras que quitar. */
function recorteDe(gris) {
  const N = REJILLA
  const filas = filasSinBarra(gris)
  if (!filas) return ''
  const columnas = tramoSinBarra(N, (x) => {
    let n = 0
    for (let y = filas[0]; y <= filas[1]; y++) if (gris[y * N + x] < OSCURO) n++
    return n / (filas[1] - filas[0] + 1)
  })
  if (!columnas) return ''
  // donde se recorta, una línea más adentro: que no quede un filo negro en el borde
  let [y0, y1] = filas
  let [x0, x1] = columnas
  if (y0 > 0) y0++
  if (y1 < N - 1) y1--
  if (x0 > 0) x0++
  if (x1 < N - 1) x1--
  const ancho = (x1 - x0 + 1) / N
  const alto = (y1 - y0 + 1) / N
  if (ancho < 0.15 || alto < 0.15) return '' // quedaría una tira: mejor no tocar
  if (ancho * alto > 0.97) return '' // no hay barras
  const f = (v) => v.toFixed(4)
  return `crop=iw*${f(ancho)}:ih*${f(alto)}:iw*${f(x0 / N)}:ih*${f(y0 / N)}`
}

/** Vota: el cuadro tiene una banda negra abajo de al menos BARRA_ABAJO del alto. */
function tieneBarraAbajo(gris) {
  const filas = filasSinBarra(gris)
  // si no queda ninguna fila sin negro, el cuadro es todo negro y no cuenta como barra de abajo
  return Boolean(filas) && (REJILLA - 1 - filas[1]) / REJILLA >= BARRA_ABAJO
}

/** Duración del video en segundos, leída del `Duration:` que ffmpeg imprime con `-i`; 0 si no se sabe. */
async function duracionDelVideo(entrada) {
  try {
    await run(ffmpegPath, ['-i', entrada], { windowsHide: true }) // sin salida ffmpeg siempre termina con error
  } catch (e) {
    const m = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(e.stderr || ''))
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  }
  return 0
}

/** Un cuadro del video en el segundo indicado, achicado a gris; null si no se pudo sacar. */
async function cuadroEn(entrada, segundo) {
  try {
    const { stdout } = await run(
      ffmpegPath,
      ['-v', 'error', '-ss', segundo.toFixed(3), '-i', entrada, '-an', '-frames:v', '1',
        '-vf', `scale=${REJILLA}:${REJILLA}:flags=area,format=gray`, '-f', 'rawvideo', '-'],
      { windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024 },
    )
    return stdout.length === REJILLA * REJILLA ? stdout : null
  } catch {
    return null
  }
}

/**
 * Busca las barras negras de un video y devuelve el filtro de ffmpeg que las recorta ('' si no hay).
 * Mira 3 cuadros (inicio, medio y final del tramo a sticker) y solo recorta si al menos 2 tienen una
 * barra negra abajo. Si recorta, usa lo más claro que estuvo cada punto entre esos cuadros, así
 * una escena oscura no se confunde con una barra y no se corta nada del video real.
 */
export async function barrasNegras(buffer, segundos = SEGUNDOS_AUDIO_MAX) {
  const dir = await mkdtemp(path.join(tmpdir(), 'stk-crop-'))
  const entrada = path.join(dir, 'entrada')
  try {
    await writeFile(entrada, buffer)
    const duracion = Math.min(await duracionDelVideo(entrada), segundos)
    if (!(duracion > 0)) return '' // imagen fija o duración desconocida: no hay cuadros que comparar
    const cuadros = (await Promise.all(POSICIONES.map((p) => cuadroEn(entrada, duracion * p)))).filter(Boolean)
    if (cuadros.length < 2) return '' // video muy corto o imagen: no alcanza para votar
    const votos = cuadros.filter(tieneBarraAbajo)
    if (votos.length < VOTOS_PARA_RECORTAR) return ''
    // lo más claro que estuvo cada punto en los cuadros que votaron: nunca se corta de más
    const maximo = new Uint8Array(REJILLA * REJILLA)
    for (const cuadro of votos) {
      for (let i = 0; i < maximo.length; i++) if (cuadro[i] > maximo[i]) maximo[i] = cuadro[i]
    }
    return recorteDe(maximo)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function stickerAnimadoConSonido(buffer) {
  const recorte = await barrasNegras(buffer, SEGUNDOS_AUDIO_MAX)
  if (recorte) console.log(`[sticker] barras recortadas: ${recorte}`)
  const [sticker, audio] = await Promise.all([
    stickerAnimado(buffer, SEGUNDOS_AUDIO_MAX, recorte),
    audioDelVideo(buffer),
  ])
  return { sticker, audio }
}

/** Primer cuadro de un video -> imagen, para hacer un sticker estático a partir de un video. */
export async function primerCuadro(buffer) {
  const dir = await mkdtemp(path.join(tmpdir(), 'stk-'))
  const entrada = path.join(dir, 'entrada')
  const salida = path.join(dir, 'cuadro.png')
  try {
    await writeFile(entrada, buffer)
    await run(ffmpegPath, ['-y', '-i', entrada, '-frames:v', '1', salida], { windowsHide: true })
    return await readFile(salida)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
