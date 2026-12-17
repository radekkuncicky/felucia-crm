// Hlídání kódů položek (nabídka, vyúčtování): stejný kód u dvou různých položek
// je skoro vždy chyba (zkopírovaný řádek, přejmenovaná položka z katalogu)
// a rozbíjí párování vyúčtování s nabídkou. Čisté funkce — UI i server.

import { bezDiakritiky } from '@/lib/hledani'

export const normNazevPolozky = (s: string | null | undefined) =>
  bezDiakritiky(s ?? '').replace(/[^a-z0-9]+/g, ' ').trim()

export const normKod = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()

/**
 * Pro každou položku, jejíž kód má i jiná položka s jiným názvem,
 * vrátí název té druhé položky (klíč = id položky).
 */
export function konfliktyKodu<T extends { id: string; kod: string | null; nazev: string | null }>(
  polozky: T[],
): Map<string, string> {
  const podleKodu = new Map<string, T[]>()
  for (const p of polozky) {
    const k = normKod(p.kod)
    if (!k) continue
    podleKodu.set(k, [...(podleKodu.get(k) ?? []), p])
  }
  const out = new Map<string, string>()
  for (const skupina of Array.from(podleKodu.values())) {
    for (const p of skupina) {
      const jiny = skupina.find((o) => normNazevPolozky(o.nazev) !== normNazevPolozky(p.nazev))
      if (jiny) out.set(p.id, jiny.nazev ?? '')
    }
  }
  return out
}
