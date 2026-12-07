// Affichage des heures en Africa/Tunis (§7B, §12). Les dates sont stockées en ISO UTC.
export const RVO_TZ = 'Africa/Tunis';

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('fr-FR', { timeZone: RVO_TZ, hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso));
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('fr-FR', { timeZone: RVO_TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('fr-FR', { timeZone: RVO_TZ, weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(iso));
}

/** Heure et minute locales (Africa/Tunis) d'un instant. */
export function tunisParts(d: Date): { y: number; m: number; day: number; hh: number; mm: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: RVO_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short'
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { y: +get('year'), m: +get('month'), day: +get('day'), hh: +get('hour'), mm: +get('minute'), weekday: wd };
}

export function addMinutes(d: Date, min: number): Date {
  return new Date(d.getTime() + min * 60_000);
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}
