// Porovnání vyúčtování s cenovou nabídkou (CN) — čistě informativní přehled.
// Párování položek: produkt/kód + název → produkt → kód (jen jednoznačný) → název + jednotka.
// Víc řádků vyúčtování se může sečíst do jedné položky CN (rozdělená položka).
// Porovnává se celá zakázka: položky všech vyúčtování (etap) se sčítají, rozpad
// po jednotlivých vyúčtováních je v `poVyu` (klíč = PolozkaVyu.vyuId).

import { bezDiakritiky } from '@/lib/hledani'
import { cenaPoSleve } from '@/lib/quoteMath'
import { normKod, normNazevPolozky } from '@/lib/kodyPolozek'

export interface PolozkaCN {
  productId: string | null
  kod: string | null
  nazev: string
  jednotka: string | null
  mnozstvi: number
  cenaZaKus: number
  sleva: number
}

export interface PolozkaVyu {
  productId: string | null
  kod: string | null
  nazev: string
  jednotka: string | null
  mnozstvi: number
  prodejniCena: number
  sleva: number
  /** ID vyúčtování, ze kterého položka pochází (rozpad do sloupců) */
  vyuId?: string
}

export type StavRadku = 'SHODA' | 'ROZDIL' | 'CHYBI' | 'NAVIC'

export interface RadekPorovnani {
  stav: StavRadku
  nazev: string
  jednotka: string
  cn: { mnozstvi: number; cenaJedn: number; celkem: number } | null
  vyu: { mnozstvi: number; cenaJedn: number; celkem: number } | null
  /** rozpad vyúčtovaného podle vyúčtování (jen ta, kde položka je) */
  poVyu: Record<string, { mnozstvi: number; celkem: number }>
  /** vyúčtováno − CN (bez DPH) */
  rozdil: number
}

export interface PorovnaniVyuctovani {
  radky: RadekPorovnani[]
  souhrn: { cnCelkem: number; vyuCelkem: number; rozdil: number; shoda: number; rozdilu: number; chybi: number; navic: number }
}

const TOLERANCE_KC = 0.5
const r2 = (n: number) => Math.round(n * 100) / 100
const normNazev = normNazevPolozky
const normJedn = (s: string | null) => bezDiakritiky(s ?? 'ks').replace(/\./g, '').trim() || 'ks'
const celkemVyu = (v: PolozkaVyu) => v.mnozstvi * cenaPoSleve(v.prodejniCena, v.sleva)

function rozpad(vs: PolozkaVyu[]): RadekPorovnani['poVyu'] {
  const out: RadekPorovnani['poVyu'] = {}
  for (const v of vs) {
    const o = (out[v.vyuId ?? ''] ??= { mnozstvi: 0, celkem: 0 })
    o.mnozstvi += v.mnozstvi
    o.celkem = r2(o.celkem + celkemVyu(v))
  }
  return out
}

type Klic = (p: PolozkaCN | PolozkaVyu) => string | null
const klicProdukt: Klic = (p) => (p.productId ? `p:${p.productId}` : null)
const klicKod: Klic = (p) => (normKod(p.kod) ? `k:${normKod(p.kod)}` : null)
const klicNazev: Klic = (p) => `n:${normNazev(p.nazev)}|${normJedn(p.jednotka)}`

export function porovnejVyuctovaniSCN(cn: PolozkaCN[], vyu: PolozkaVyu[]): PorovnaniVyuctovani {
  const prirazeno: PolozkaVyu[][] = cn.map(() => [])
  const navic: PolozkaVyu[] = []

  // Párování ve fázích přes celé vyúčtování (ne podle pořadí řádků):
  //  1. stejný produkt/kód A stejný název — nejsilnější shoda
  //  2. stejný produkt, 3. stejný kód — jen když je klíč v CN jednoznačný
  //     (všechny položky CN s tím klíčem mají stejný název); jinak kód lže
  //     (zkopírovaný řádek, přejmenovaná položka z katalogu) a rozhodne název
  //  4. název + jednotka
  const kandidati = (klic: Klic, v: PolozkaVyu) => {
    const kv = klic(v)
    return kv ? cn.map((c, i) => (klic(c) === kv ? i : -1)).filter((i) => i >= 0) : []
  }
  const stejnyNazev = (i: number, v: PolozkaVyu) => klicNazev(cn[i]) === klicNazev(v)
  const jednoznacny = (idx: number[]) => new Set(idx.map((i) => klicNazev(cn[i]))).size === 1
  const vyber = (idx: number[]) => (idx.length ? (idx.find((i) => prirazeno[i].length === 0) ?? idx[0]) : -1)

  const faze: ((v: PolozkaVyu) => number)[] = [
    (v) => vyber(Array.from(new Set([...kandidati(klicProdukt, v), ...kandidati(klicKod, v)])).filter((i) => stejnyNazev(i, v))),
    (v) => { const k = kandidati(klicProdukt, v); return jednoznacny(k) ? vyber(k) : -1 },
    (v) => { const k = kandidati(klicKod, v); return jednoznacny(k) ? vyber(k) : -1 },
    (v) => vyber(kandidati(klicNazev, v)),
  ]

  let zbyva = vyu
  for (const najdi of faze) {
    const dalsi: PolozkaVyu[] = []
    for (const v of zbyva) {
      const idx = najdi(v)
      if (idx >= 0) prirazeno[idx].push(v)
      else dalsi.push(v)
    }
    zbyva = dalsi
  }
  navic.push(...zbyva)

  const radky: RadekPorovnani[] = []
  cn.forEach((c, i) => {
    const cnCelkem = r2(c.mnozstvi * cenaPoSleve(c.cenaZaKus, c.sleva))
    const cnData = { mnozstvi: c.mnozstvi, cenaJedn: r2(cenaPoSleve(c.cenaZaKus, c.sleva)), celkem: cnCelkem }
    const vs = prirazeno[i]
    if (vs.length === 0) {
      radky.push({ stav: 'CHYBI', nazev: c.nazev, jednotka: c.jednotka ?? 'ks', cn: cnData, vyu: null, poVyu: {}, rozdil: -cnCelkem })
      return
    }
    const mnozstvi = vs.reduce((s, v) => s + v.mnozstvi, 0)
    const celkem = r2(vs.reduce((s, v) => s + celkemVyu(v), 0))
    const rozdil = r2(celkem - cnCelkem)
    const shoda = Math.abs(mnozstvi - c.mnozstvi) < 1e-9 && Math.abs(rozdil) <= TOLERANCE_KC
    radky.push({
      stav: shoda ? 'SHODA' : 'ROZDIL',
      nazev: c.nazev,
      jednotka: c.jednotka ?? 'ks',
      cn: cnData,
      vyu: { mnozstvi, cenaJedn: mnozstvi ? r2(celkem / mnozstvi) : 0, celkem },
      poVyu: rozpad(vs),
      rozdil: shoda ? 0 : rozdil,
    })
  })
  // položky navíc: stejná položka z víc vyúčtování = jeden řádek
  const skupiny = new Map<string, PolozkaVyu[]>()
  for (const v of navic) {
    const k = (klicProdukt(v) ?? klicKod(v) ?? '') + '|' + klicNazev(v)
    skupiny.set(k, [...(skupiny.get(k) ?? []), v])
  }
  for (const vs of Array.from(skupiny.values())) {
    const mnozstvi = vs.reduce((s, v) => s + v.mnozstvi, 0)
    const celkem = r2(vs.reduce((s, v) => s + celkemVyu(v), 0))
    radky.push({
      stav: 'NAVIC', nazev: vs[0].nazev, jednotka: vs[0].jednotka ?? 'ks', cn: null,
      vyu: { mnozstvi, cenaJedn: mnozstvi ? r2(celkem / mnozstvi) : 0, celkem }, poVyu: rozpad(vs), rozdil: celkem,
    })
  }

  const cnCelkem = r2(radky.reduce((s, r) => s + (r.cn?.celkem ?? 0), 0))
  const vyuCelkem = r2(radky.reduce((s, r) => s + (r.vyu?.celkem ?? 0), 0))
  const pocet = (st: StavRadku) => radky.filter((r) => r.stav === st).length
  return {
    radky,
    souhrn: { cnCelkem, vyuCelkem, rozdil: r2(vyuCelkem - cnCelkem), shoda: pocet('SHODA'), rozdilu: pocet('ROZDIL'), chybi: pocet('CHYBI'), navic: pocet('NAVIC') },
  }
}
