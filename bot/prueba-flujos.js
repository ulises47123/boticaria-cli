// Pruebas del motor de flujos, sin WhatsApp ni red: node prueba-flujos.js
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { coincide, correrDesde, crearMemoria, crearMemoriaEnRam, dispararFlujos, iniciarReloj, probarFlujo, rellenar, variablesBase } from './flujos.js'
import { normalizarFlujo } from './flujos-tipos.js'

// ---------- ayudas ----------

const evento = (extra = {}) => ({
  tipo: 'mensaje', texto: '', esComando: false, comando: '', args: '', medio: '', esGrupo: false,
  chat: '5491100000000@s.whatsapp.net', grupo: '', autor: 'Ana', numero: '5491100000000', nivel: 'todos', deMi: false,
  ...extra,
})

const cmdEv = (comando, args = '', extra = {}) => evento({ texto: `/${comando}${args ? ` ${args}` : ''}`, esComando: true, comando, args, ...extra })

const nodo = (id, tipo, datos = {}) => ({ id, tipo, x: 0, y: 0, datos })
const con = (desde, salida, hacia) => ({ desde, salida, hacia })

function flujo(id, nodos, conexiones, extra = {}) {
  const f = normalizarFlujo({ id, nombre: 'Prueba', activo: true, nodos, conexiones, ...extra })
  assert.ok(f, 'el flujo de prueba tiene que ser válido')
  return f
}

function herramientasFalsas() {
  const log = []
  return {
    log,
    responder: async (texto, opciones) => { log.push(['responder', texto, opciones]) },
    enviar: async (jid, texto) => { log.push(['enviar', jid, texto]) },
    reaccionar: async (emoji) => { log.push(['reaccionar', emoji]) },
    comando: async (texto) => { log.push(['comando', texto]) },
    mica: async (pregunta) => { log.push(['mica', pregunta]); return 'respuesta de Mica' },
    anotar: (texto, nivel) => { log.push(['anotar', texto, nivel]) },
  }
}

const textosDe = (h, tipo = 'responder') => h.log.filter((x) => x[0] === tipo).map((x) => x[1])
const tick = () => new Promise((resolver) => setImmediate(resolver))
const primerDisparador = (f) => f.nodos.find((n) => n.tipo.startsWith('disparador.'))

// ---------- pruebas ----------

const pruebas = []
const prueba = (nombre, fn) => pruebas.push([nombre, fn])

prueba('rellenar: rutas, JSON sin tocar, faltantes, objetos y tope', () => {
  assert.equal(rellenar('Hola {autor}, {a.b.0.c}!', { autor: 'Ana', a: { b: [{ c: 'x' }] } }), 'Hola Ana, x!')
  assert.equal(rellenar('{"a":1} y {x}', { x: 'z' }), '{"a":1} y z')
  assert.equal(rellenar('{nada} fin', {}), ' fin')
  assert.equal(rellenar('{obj}', { obj: { p: 1 } }), '{"p":1}')
  assert.equal(rellenar('{arr}', { arr: [1, 2] }), '[1,2]')
  assert.equal(rellenar('{a-b} {x y} {1x}', { 'a-b': 'no' }), '{a-b} {x y} {1x}')
  assert.equal(rellenar('a'.repeat(20000)).length, 10000)
})

prueba('variablesBase: hora, fecha y día en la zona pedida', () => {
  const v = variablesBase(evento({ texto: 'hola', args: 'x', comando: 'c', autor: 'Ana', numero: '549', grupo: 'G', medio: 'imagen' }), {
    ahora: new Date('2026-12-07T12:05:00Z'),
    zona: 'America/Argentina/Buenos_Aires',
  })
  assert.equal(v.hora, '09:05')
  assert.equal(v.fecha, '07/12/2026')
  assert.equal(v.dia, 'lunes')
  assert.equal(v.texto, 'hola')
  assert.equal(v.args, 'x')
  assert.equal(v.medio, 'imagen')
  assert.ok(Number.isInteger(v.azar) && v.azar >= 1 && v.azar <= 100)
  const invalida = variablesBase(evento(), { zona: 'Marte/Olimpo' })
  assert.match(invalida.hora, /^\d\d:\d\d$/)
})

prueba('coincide: disparador de comando', () => {
  const c = nodo('c', 'disparador.comando', { nombre: 'hola' })
  assert.equal(coincide(c, cmdEv('hola', '', { deMi: true })), true)
  assert.equal(coincide(c, cmdEv('chau')), false)
  assert.equal(coincide(c, evento({ texto: 'hola' })), false)
})

prueba('coincide: palabra clave contiene con puntuación y acentos', () => {
  const p = nodo('p', 'disparador.palabra', { palabras: 'hola, buenas', modo: 'contiene' })
  assert.equal(coincide(p, evento({ texto: '¡hola!' })), true)
  assert.equal(coincide(p, evento({ texto: 'HOLA amigo' })), true)
  assert.equal(coincide(p, evento({ texto: 'holaa' })), false)
  assert.equal(coincide(p, evento({ texto: 'buenhola' })), false)
  assert.equal(coincide(p, evento({ texto: 'buenas, ¿qué tal?' })), true)
  assert.equal(coincide(p, evento({ texto: 'hola', deMi: true })), false)
  assert.equal(coincide(p, cmdEv('hola')), false)
  assert.equal(coincide(p, evento({ texto: '   ' })), false)
})

prueba('coincide: palabra clave exacto, empieza y regex (incluida la inválida)', () => {
  const exacto = nodo('p', 'disparador.palabra', { palabras: 'hola', modo: 'exacto' })
  assert.equal(coincide(exacto, evento({ texto: ' Hola ' })), true)
  assert.equal(coincide(exacto, evento({ texto: 'hola amigo' })), false)
  const empieza = nodo('p', 'disparador.palabra', { palabras: 'hola', modo: 'empieza' })
  assert.equal(coincide(empieza, evento({ texto: 'hola a todos' })), true)
  assert.equal(coincide(empieza, evento({ texto: 'te digo hola' })), false)
  const regex = nodo('p', 'disparador.palabra', { palabras: '^sí$', modo: 'regex' })
  assert.equal(coincide(regex, evento({ texto: 'SÍ' })), true) // la bandera i ignora mayúsculas, también con acentos
  assert.equal(coincide(regex, evento({ texto: 'sí' })), true)
  const invalida = nodo('p', 'disparador.palabra', { palabras: '(abierto', modo: 'regex' })
  assert.equal(coincide(invalida, evento({ texto: '(abierto' })), false)
})

prueba('coincide: mensaje, medio y reloj', () => {
  const todos = nodo('m', 'disparador.mensaje', { donde: 'todos' })
  assert.equal(coincide(todos, evento({ texto: 'algo' })), true)
  assert.equal(coincide(todos, evento({ texto: '/algo', esComando: true, comando: 'algo' })), false)
  const grupos = nodo('m', 'disparador.mensaje', { donde: 'grupos' })
  assert.equal(coincide(grupos, evento({ texto: 'x', esGrupo: true })), true)
  assert.equal(coincide(grupos, evento({ texto: 'x', esGrupo: false })), false)
  const privados = nodo('m', 'disparador.mensaje', { donde: 'privados' })
  assert.equal(coincide(privados, evento({ texto: 'x', esGrupo: false })), true)
  const medio = nodo('d', 'disparador.medio', { tipoMedio: 'imagen' })
  assert.equal(coincide(medio, evento({ medio: 'imagen' })), true)
  assert.equal(coincide(medio, evento({ medio: 'video' })), false)
  assert.equal(coincide(medio, evento({ medio: 'imagen', deMi: true })), false)
  const reloj = nodo('i', 'disparador.intervalo', { minutos: 5, chat: '' })
  assert.equal(coincide(reloj, evento({ texto: 'x' })), false)
})

prueba('dispararFlujos: consumido con comando y flujos inactivos ignorados', async () => {
  const f = flujo('f', [nodo('t', 'disparador.comando', { nombre: 'hola' }), nodo('r', 'accion.responder', { texto: 'Hola {autor}' })], [con('t', 'siguiente', 'r')])
  const h = herramientasFalsas()
  const r = dispararFlujos([f], cmdEv('hola'), h)
  assert.equal(r.consumido, true)
  await r.corridas
  assert.deepEqual(textosDe(h), ['Hola Ana'])

  const inactivo = flujo('g', [nodo('t', 'disparador.comando', { nombre: 'hola' }), nodo('r', 'accion.responder', { texto: 'no' })], [con('t', 'siguiente', 'r')], { activo: false })
  const h2 = herramientasFalsas()
  const r2 = dispararFlujos([inactivo], cmdEv('hola'), h2)
  assert.equal(r2.consumido, false)
  await r2.corridas
  assert.deepEqual(textosDe(h2), [])
})

prueba('dispararFlujos: como máximo 5 corridas a la vez por chat', async () => {
  const nodos = [nodo('e', 'logica.esperar', { segundos: 1 }), nodo('r', 'accion.responder', { texto: 'x' })]
  const conexiones = [con('e', 'siguiente', 'r')]
  for (let i = 1; i <= 6; i++) {
    nodos.push(nodo(`t${i}`, 'disparador.comando', { nombre: 'hola' }))
    conexiones.push(con(`t${i}`, 'siguiente', 'e'))
  }
  const f = flujo('f', nodos, conexiones)
  const pendientes = []
  const h = herramientasFalsas()
  const r = dispararFlujos([f], cmdEv('hola'), h, { esperar: () => new Promise((resolver) => pendientes.push(resolver)) })
  assert.equal(r.consumido, true)
  await tick()
  assert.equal(pendientes.length, 5)
  const avisos = h.log.filter((x) => x[0] === 'anotar' && x[1].includes('Demasiados flujos'))
  assert.equal(avisos.length, 1)
  assert.equal(avisos[0][2], 'error')
  pendientes.splice(0).forEach((resolver) => resolver())
  await r.corridas
  assert.equal(textosDe(h).length, 5)
})

prueba('condicion.texto: rama si y rama no', async () => {
  const f = flujo('f', [
    nodo('m', 'disparador.mensaje'),
    nodo('c', 'condicion.texto', { valor: '{texto}', operador: 'contiene', comparar: 'hola' }),
    nodo('si', 'accion.responder', { texto: 'SI' }),
    nodo('no', 'accion.responder', { texto: 'NO' }),
  ], [con('m', 'siguiente', 'c'), con('c', 'si', 'si'), con('c', 'no', 'no')])
  const h = herramientasFalsas()
  await dispararFlujos([f], evento({ texto: 'Hola a todos' }), h).corridas
  await dispararFlujos([f], evento({ texto: 'chau' }), h).corridas
  assert.deepEqual(textosDe(h), ['SI', 'NO'])
})

prueba('logica.contador: sigue contando entre dos corridas con la misma memoria', async () => {
  const f = flujo('f', [
    nodo('t', 'disparador.comando', { nombre: 'cuenta' }),
    nodo('c', 'logica.contador', { nombre: 'n', operacion: 'sumar', cantidad: 1, alcance: 'chat' }),
    nodo('r', 'accion.responder', { texto: '{n}' }),
  ], [con('t', 'siguiente', 'c'), con('c', 'siguiente', 'r')])
  const memoria = crearMemoriaEnRam()
  const h = herramientasFalsas()
  const primera = await correrDesde(f, primerDisparador(f), cmdEv('cuenta'), h, { memoria })
  const segunda = await correrDesde(f, primerDisparador(f), cmdEv('cuenta'), h, { memoria })
  assert.deepEqual(textosDe(h), ['1', '2'])
  assert.equal(primera.variables.n, 1)
  assert.equal(segunda.variables.n, 2)
  assert.equal(primera.error, '')
})

prueba('logica.variable con alcance chat se lee en una corrida posterior', async () => {
  const guardar = flujo('g', [
    nodo('t', 'disparador.comando', { nombre: 'guardar' }),
    nodo('v', 'logica.variable', { nombre: 'ciudad', valor: '{args}', alcance: 'chat' }),
  ], [con('t', 'siguiente', 'v')])
  const leer = flujo('l', [
    nodo('t', 'disparador.comando', { nombre: 'leer' }),
    nodo('r', 'accion.responder', { texto: '{ciudad}' }),
  ], [con('t', 'siguiente', 'r')])
  const memoria = crearMemoriaEnRam()
  const h = herramientasFalsas()
  await correrDesde(guardar, primerDisparador(guardar), cmdEv('guardar', 'Rosario'), h, { memoria })
  await correrDesde(leer, primerDisparador(leer), cmdEv('leer'), h, { memoria })
  // En otro chat no hay nada guardado: la respuesta sale vacía y el bot no manda nada.
  const otro = await correrDesde(leer, primerDisparador(leer), cmdEv('leer', '', { chat: 'otro@s.whatsapp.net' }), h, { memoria })
  assert.deepEqual(textosDe(h), ['Rosario'])
  assert.equal(otro.variables.ciudad, undefined)
  assert.equal(otro.pasos.at(-1).nota, 'Mensaje vacío: no se mandó nada')
})

prueba('logica.codigo: ok, error al tirar y tiempo agotado van por sus salidas', async () => {
  const armar = (codigo) => flujo('c', [
    nodo('t', 'disparador.comando', { nombre: 'codigo' }),
    nodo('k', 'logica.codigo', { codigo }),
    nodo('ok', 'accion.responder', { texto: '{palabras}' }),
    nodo('mal', 'accion.responder', { texto: 'ERR {error}' }),
  ], [con('t', 'siguiente', 'k'), con('k', 'ok', 'ok'), con('k', 'error', 'mal')])

  const h1 = herramientasFalsas()
  const bien = await correrDesde(armar('return { palabras: vars.args.split(" ").length }'), primerDisparador(armar('return {}')), cmdEv('codigo', 'uno dos'), h1)
  assert.deepEqual(textosDe(h1), ['2'])
  assert.equal(bien.error, '')

  const h2 = herramientasFalsas()
  const f2 = armar('throw new Error("mal")')
  await correrDesde(f2, primerDisparador(f2), cmdEv('codigo', 'x'), h2)
  assert.deepEqual(textosDe(h2), ['ERR mal'])

  const h3 = herramientasFalsas()
  const f3 = armar('while (true) {}')
  const tiempo = await correrDesde(f3, primerDisparador(f3), cmdEv('codigo', 'x'), h3)
  assert.equal(textosDe(h3).length, 1)
  assert.match(textosDe(h3)[0], /^ERR .*demasiado/)
  assert.equal(tiempo.error, '')
})

prueba('accion.http: JSON ok, 500 a la rama de error, URL inválida', async () => {
  const armar = () => flujo('h', [
    nodo('t', 'disparador.comando', { nombre: 'api' }),
    nodo('p', 'accion.http', { metodo: 'GET', url: 'https://ejemplo.test/datos', variable: 'resultado' }),
    nodo('ok', 'accion.responder', { texto: '{resultado.valor}' }),
    nodo('mal', 'accion.responder', { texto: 'ERR {error}' }),
  ], [con('t', 'siguiente', 'p'), con('p', 'ok', 'ok'), con('p', 'error', 'mal')])

  const llamadas = []
  const fetchBien = async (url, init) => {
    llamadas.push([url, init])
    return new Response(JSON.stringify({ valor: 42 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const h1 = herramientasFalsas()
  const f = armar()
  await correrDesde(f, primerDisparador(f), cmdEv('api'), h1, { fetchImpl: fetchBien })
  assert.deepEqual(textosDe(h1), ['42'])
  assert.equal(llamadas[0][0], 'https://ejemplo.test/datos')

  const h2 = herramientasFalsas()
  await correrDesde(f, primerDisparador(f), cmdEv('api'), h2, { fetchImpl: async () => new Response('caído', { status: 500 }) })
  assert.deepEqual(textosDe(h2), ['ERR La página contestó 500'])

  const h3 = herramientasFalsas()
  const post = flujo('p', [
    nodo('t', 'disparador.comando', { nombre: 'post' }),
    nodo('p', 'accion.http', { metodo: 'POST', url: 'https://ejemplo.test/x', cuerpo: '{"a":1}' }),
  ], [con('t', 'siguiente', 'p')])
  const llamadasPost = []
  await correrDesde(post, primerDisparador(post), cmdEv('post'), h3, { fetchImpl: async (url, init) => { llamadasPost.push(init); return new Response('{}', { status: 200 }) } })
  assert.equal(llamadasPost[0].headers['content-type'], 'application/json')
  assert.equal(llamadasPost[0].body, '{"a":1}')

  const h4 = herramientasFalsas()
  const invalida = flujo('i', [
    nodo('t', 'disparador.comando', { nombre: 'api' }),
    nodo('p', 'accion.http', { metodo: 'GET', url: 'ftp://ejemplo.test', variable: 'resultado' }),
    nodo('mal', 'accion.responder', { texto: 'ERR {error}' }),
  ], [con('t', 'siguiente', 'p'), con('p', 'error', 'mal')])
  await correrDesde(invalida, primerDisparador(invalida), cmdEv('api'), h4, { fetchImpl: fetchBien })
  assert.deepEqual(textosDe(h4), ['ERR La dirección tiene que empezar con http:// o https://'])
})

prueba('accion.enviar: normaliza el destino y avisa si no sirve', async () => {
  const armar = (chat) => flujo('e', [
    nodo('t', 'disparador.comando', { nombre: 'enviar' }),
    nodo('s', 'accion.enviar', { chat, texto: 'hola' }),
  ], [con('t', 'siguiente', 's')])

  const h1 = herramientasFalsas()
  const f1 = armar('+54 9 11 2233-4455')
  await correrDesde(f1, primerDisparador(f1), cmdEv('enviar'), h1)
  assert.deepEqual(h1.log.filter((x) => x[0] === 'enviar'), [['enviar', '5491122334455@s.whatsapp.net', 'hola']])

  const h2 = herramientasFalsas()
  const f2 = armar('120363000000000000@g.us')
  await correrDesde(f2, primerDisparador(f2), cmdEv('enviar'), h2)
  assert.equal(h2.log.find((x) => x[0] === 'enviar')[1], '120363000000000000@g.us')

  const h3 = herramientasFalsas()
  const f3 = armar('hola')
  const r = await correrDesde(f3, primerDisparador(f3), cmdEv('enviar'), h3)
  assert.equal(h3.log.filter((x) => x[0] === 'enviar').length, 0)
  assert.match(r.error, /no es válido/)
  assert.ok(h3.log.some((x) => x[0] === 'anotar' && x[1].startsWith('Flujo «Prueba»:') && x[2] === 'error'))
})

prueba('protección contra bucles: corta al llegar a maxPasos', async () => {
  const f = flujo('bucle', [
    nodo('a', 'disparador.mensaje'),
    nodo('b', 'logica.variable', { nombre: 'x', valor: '1' }),
    nodo('c', 'logica.variable', { nombre: 'y', valor: '2' }),
  ], [con('a', 'siguiente', 'b'), con('b', 'siguiente', 'c'), con('c', 'siguiente', 'b')])
  const h = herramientasFalsas()
  const r = await correrDesde(f, f.nodos[0], evento({ texto: 'hola' }), h, { maxPasos: 10 })
  assert.equal(r.pasos.length, 10)
  assert.equal(r.error, 'El flujo dio demasiadas vueltas (más de 10 pasos).')
})

prueba('probarFlujo: salidas, y aviso cuando el mensaje no activa el disparador', async () => {
  const f = flujo('p', [
    nodo('t', 'disparador.comando', { nombre: 'hola' }),
    nodo('e', 'logica.esperar', { segundos: 3 }),
    nodo('r', 'accion.responder', { texto: 'Hola {autor}' }),
  ], [con('t', 'siguiente', 'e'), con('e', 'siguiente', 'r')])

  const bien = await probarFlujo(f, { texto: '/hola' })
  assert.deepEqual(bien.salidas, [{ tipo: 'responder', texto: 'Hola Prueba' }])
  assert.equal(bien.aviso, '')
  assert.equal(bien.error, '')
  const espera = bien.pasos.find((p) => p.tipo === 'logica.esperar')
  assert.equal(espera.nota, 'Esperó 3 s (en la prueba no se espera)')

  const nada = await probarFlujo(f, { texto: 'nada' })
  assert.equal(nada.aviso, 'El mensaje de prueba no activa ningún disparador: se probó desde «Comando».')
  assert.deepEqual(nada.salidas, [{ tipo: 'responder', texto: 'Hola Prueba' }])

  const roto = await probarFlujo(null)
  assert.equal(roto.error, 'El flujo no se entiende.')
})

prueba('crearMemoria: persiste en archivo, descarta lo corrupto y respeta los topes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'flujos-prueba-'))
  try {
    const archivo = join(dir, 'memoria.json')
    const m1 = crearMemoria(archivo)
    m1.poner('global', 'x', 5)
    m1.poner('chat:a', 't', 'hola')
    m1.guardarYa()
    assert.ok(existsSync(archivo))
    assert.equal(existsSync(`${archivo}.tmp`), false)

    const m2 = crearMemoria(archivo)
    assert.equal(m2.obtener('global', 'x'), 5)
    assert.deepEqual(m2.todas('chat:a'), { t: 'hola' })

    writeFileSync(archivo, '{roto')
    const m3 = crearMemoria(archivo)
    assert.deepEqual(m3.todas('global'), {})

    const ram = crearMemoriaEnRam()
    for (let i = 0; i < 205; i++) ram.poner('global', `v${i}`, i)
    assert.equal(Object.keys(ram.todas('global')).length, 200)
    ram.poner('chat:z', 'grande', 'x'.repeat(3000))
    assert.equal(ram.obtener('chat:z', 'grande').length, 2000)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

prueba('iniciarReloj: intervalo no dispara la primera vez y sí cuando pasan los minutos', async () => {
  let t = Date.parse('2026-12-07T12:00:00Z')
  const enviados = []
  const f = normalizarFlujo({
    id: 'iv', nombre: 'Cada 5', activo: true,
    nodos: [nodo('i', 'disparador.intervalo', { minutos: 5, chat: '5491122334455' }), nodo('e', 'accion.enviar', { chat: '5491122334455', texto: 'tic' })],
    conexiones: [con('i', 'siguiente', 'e')],
  })
  const reloj = iniciarReloj({
    flujos: () => [f],
    herramientasPara: () => ({ enviar: async (jid, texto) => { enviados.push([jid, texto]) }, anotar() {} }),
    ahora: () => new Date(t),
    intervaloMs: 1e9,
  })
  try {
    reloj.revisar()
    await tick()
    assert.equal(enviados.length, 0)
    t += 4 * 60000
    reloj.revisar()
    await tick()
    assert.equal(enviados.length, 0)
    t += 60000
    reloj.revisar()
    await tick()
    assert.deepEqual(enviados, [['5491122334455@s.whatsapp.net', 'tic']])
    reloj.revisar()
    await tick()
    assert.equal(enviados.length, 1)
  } finally {
    reloj.parar()
  }
})

prueba('iniciarReloj: horario dispara una vez por día, según el día de la semana', async () => {
  let t = Date.parse('2026-12-07T12:00:00Z') // lunes
  const enviados = []
  const diario = normalizarFlujo({
    id: 'ho', nombre: 'Diario', activo: true,
    nodos: [nodo('h', 'disparador.horario', { hora: '12:00', dias: 'todos', chat: '5491122334455' }), nodo('e', 'accion.enviar', { chat: '5491122334455', texto: 'buen día' })],
    conexiones: [con('h', 'siguiente', 'e')],
  })
  const finde = normalizarFlujo({
    id: 'fi', nombre: 'Finde', activo: true,
    nodos: [nodo('h', 'disparador.horario', { hora: '12:00', dias: 'finde', chat: '5491122334455' }), nodo('e', 'accion.enviar', { chat: '5491122334455', texto: 'finde' })],
    conexiones: [con('h', 'siguiente', 'e')],
  })
  const reloj = iniciarReloj({
    flujos: () => [diario, finde],
    herramientasPara: () => ({ enviar: async (jid, texto) => { enviados.push(texto) }, anotar() {} }),
    opciones: () => ({ zona: 'UTC' }),
    ahora: () => new Date(t),
    intervaloMs: 1e9,
  })
  try {
    reloj.revisar()
    await tick()
    assert.deepEqual(enviados, ['buen día'])
    reloj.revisar()
    t += 60000 // 12:01
    reloj.revisar()
    await tick()
    assert.deepEqual(enviados, ['buen día'])
    t = Date.parse('2026-12-08T12:00:00Z') // martes
    reloj.revisar()
    await tick()
    assert.deepEqual(enviados, ['buen día', 'buen día'])
    t = Date.parse('2026-12-12T12:00:00Z') // sábado
    reloj.revisar()
    await tick()
    assert.deepEqual(enviados, ['buen día', 'buen día', 'buen día', 'finde']) // el orden es el de los flujos
  } finally {
    reloj.parar()
  }
})

prueba('iniciarReloj: horario con chat inválido avisa una sola vez', async () => {
  const t = Date.parse('2026-12-07T12:00:00Z')
  const avisos = []
  const malo = normalizarFlujo({
    id: 'mal', nombre: 'Sin chat', activo: true,
    nodos: [nodo('h', 'disparador.horario', { hora: '12:00', dias: 'todos', chat: '' }), nodo('e', 'accion.registro', { texto: 'x' })],
    conexiones: [con('h', 'siguiente', 'e')],
  })
  const reloj = iniciarReloj({
    flujos: () => [malo],
    herramientasPara: () => ({ anotar: (texto, nivel) => { avisos.push([texto, nivel]) } }),
    opciones: () => ({ zona: 'UTC' }),
    ahora: () => new Date(t),
    intervaloMs: 1e9,
  })
  try {
    reloj.revisar()
    reloj.revisar()
    await tick()
    assert.equal(avisos.length, 1)
    assert.equal(avisos[0][0], 'Flujo «Sin chat»: el disparador por horario no tiene un chat válido.')
    assert.equal(avisos[0][1], 'error')
  } finally {
    reloj.parar()
  }
})

// ---------- correr ----------

let pasaron = 0
for (const [nombre, fn] of pruebas) {
  try {
    await fn()
    pasaron++
    console.log(`ok - ${nombre}`)
  } catch (e) {
    process.exitCode = 1
    console.log(`FALLA - ${nombre}\n  ${e.message}`)
  }
}
if (pasaron === pruebas.length) console.log(`OK: ${pasaron} de ${pruebas.length} pruebas pasaron`)
else console.log(`FALLARON ${pruebas.length - pasaron} de ${pruebas.length} pruebas`)
