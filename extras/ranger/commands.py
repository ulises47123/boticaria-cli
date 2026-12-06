# -*- coding: utf-8 -*-
# Comandos extra en español para ranger 1.9.4.
# Copiar a ~/.config/ranger/commands.py

import os
import subprocess

from ranger.api.commands import Command

AYUDA_PATH = os.path.expanduser("~/.config/ranger/AYUDA.txt")


class ayuda(Command):
    """:ayuda  Muestra la guía de atajos en español."""

    def execute(self):
        if not os.path.isfile(AYUDA_PATH):
            self.fm.notify("No encuentro AYUDA.txt en ~/.config/ranger/", bad=True)
            return
        self.fm.run(["less", AYUDA_PATH])


class tamano(Command):
    """:tamano  Calcula cuánto ocupan los archivos seleccionados."""

    def execute(self):
        seleccion = self.fm.thistab.get_selection()
        if not seleccion:
            self.fm.notify("No hay nada seleccionado.", bad=True)
            return
        rutas = [f.path for f in seleccion]
        try:
            salida = subprocess.run(["du", "-shc"] + rutas,
                                    capture_output=True, text=True)
            total = salida.stdout.strip().splitlines()[-1].split()[0]
        except (OSError, IndexError):
            self.fm.notify("No pude calcular el tamaño.", bad=True)
            return
        self.fm.notify("Ocupan: " + total)


class nueva_carpeta(Command):
    """:nueva_carpeta <nombre>  Crea una carpeta en el directorio actual."""

    def execute(self):
        nombre = self.rest(1).strip()
        if not nombre:
            self.fm.notify("Falta el nombre: :nueva_carpeta <nombre>", bad=True)
            return
        ruta = os.path.join(self.fm.thisdir.path, os.path.expanduser(nombre))
        if os.path.exists(ruta):
            self.fm.notify("Ya existe: " + nombre, bad=True)
            return
        os.makedirs(ruta)
        self.fm.reload_cwd()
        self.fm.notify("Carpeta creada: " + nombre)


class ir_descargas(Command):
    """:ir_descargas  Va a la carpeta Descargas del celular."""

    def execute(self):
        ruta = os.path.expanduser("~/storage/downloads")
        if not os.path.isdir(ruta):
            self.fm.notify("Primero corré termux-setup-storage para "
                           "ver tus archivos del celular.", bad=True)
            return
        self.fm.cd(ruta)
