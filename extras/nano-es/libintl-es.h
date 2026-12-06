/* Lo mínimo de <libintl.h> que usa nano. Termux compila sin traducciones (--disable-nls) y no trae
 * libintl, así que estas funciones las da traduccion.c con la tabla en español adentro. */
#ifndef LIBINTL_ES_H
#define LIBINTL_ES_H

char *gettext(const char *msgid);
char *ngettext(const char *singular, const char *plural, unsigned long int n);
char *bindtextdomain(const char *domainname, const char *dirname);
char *textdomain(const char *domainname);

#endif
