#!/usr/bin/env python3
"""Arma traduccion-tabla.h (la tabla en español que usa traduccion.c) a partir del es.po de nano.

Uso: python3 generar-tabla.py ruta/a/nano-X.Y/po/es.po > traduccion-tabla.h

El es.po es la traducción oficial de nano (Proyecto de Traducción, GPL). Las cadenas del .po ya usan
los mismos escapes que C, así que se copian tal cual. Se saltan las entradas difusas («fuzzy»), las
vacías y la cabecera.
"""
import re
import sys


ESCAPES = {'n': 10, 't': 9, 'r': 13, 'a': 7, 'b': 8, 'f': 12, 'v': 11, '\\': 92, '"': 34, "'": 39, '?': 63}


def bytes_reales(cadena):
    """Los bytes de una cadena de C ya interpretada (los escapes resueltos)."""
    crudo = cadena.encode('utf-8')
    salida = bytearray()
    i = 0
    while i < len(crudo):
        c = crudo[i]
        if c != 92:  # barra invertida
            salida.append(c)
            i += 1
            continue
        sig = chr(crudo[i + 1])
        if sig in ESCAPES:
            salida.append(ESCAPES[sig])
            i += 2
        elif sig in '01234567':
            j = i + 1
            while j < len(crudo) and j < i + 4 and chr(crudo[j]) in '01234567':
                j += 1
            salida.append(int(crudo[i + 1:j], 8) & 0xFF)
            i = j
        elif sig == 'x':
            j = i + 2
            while j < len(crudo) and chr(crudo[j]) in '0123456789abcdefABCDEF':
                j += 1
            salida.append(int(crudo[i + 2:j], 16) & 0xFF)
            i = j
        else:
            raise ValueError(f'escape desconocido en: {cadena!r}')
    return bytes(salida)


def leer_entradas(texto):
    entradas = []
    actual = {}
    clave = None
    difusa = False

    def cerrar():
        nonlocal actual, difusa
        if actual.get('msgid') and not difusa:
            entradas.append(actual)
        actual = {}
        difusa = False

    for linea in texto.splitlines():
        if not linea.strip():
            cerrar()
            clave = None
            continue
        if linea.startswith('#,') and 'fuzzy' in linea:
            difusa = True
            continue
        if linea.startswith('#'):
            continue
        m = re.match(r'^(msgid|msgid_plural|msgstr|msgstr\[(\d)\])\s+"(.*)"$', linea)
        if m:
            clave = m.group(1)
            actual[clave] = m.group(3)
            continue
        m = re.match(r'^"(.*)"$', linea)
        if m and clave:
            actual[clave] += m.group(1)
    cerrar()
    return entradas


def main():
    sys.stdout.reconfigure(encoding='utf-8', newline='\n')
    with open(sys.argv[1], encoding='utf-8') as f:
        entradas = leer_entradas(f.read())

    filas = []
    for e in entradas:
        if 'msgid_plural' in e:
            uno, varios = e.get('msgstr[0]', ''), e.get('msgstr[1]', '')
            if uno and varios:
                filas.append((e['msgid'], uno, varios))
        elif e.get('msgstr'):
            filas.append((e['msgid'], e['msgstr'], None))

    # bsearch con strcmp: el orden tiene que ser el de los bytes que quedan en el programa (ya sin
    # escapes: "\n" es un solo byte), no el del texto del .po
    filas.sort(key=lambda f: bytes_reales(f[0]))
    vistos = set()
    print('/* Generado por generar-tabla.py desde el es.po de nano. No editar a mano. */')
    print('static const struct traduccion TABLA[] = {')
    for original, uno, varios in filas:
        if original in vistos:
            continue
        vistos.add(original)
        plural = f'"{varios}"' if varios is not None else 'NULL'
        print(f'\t{{"{original}", "{uno}", {plural}}},')
    print('};')
    print(f'/* {len(vistos)} cadenas */')


if __name__ == '__main__':
    main()
