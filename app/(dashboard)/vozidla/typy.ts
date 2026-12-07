import type { serializeParkVozidlo, serializeZavada, TerminInfo, TerminStav } from '@/lib/vozovyPark'

export type ParkVozidlo = ReturnType<typeof serializeParkVozidlo>
export type Zavada = ReturnType<typeof serializeZavada>
export type { TerminInfo, TerminStav }

export const STAV_CLS: Record<TerminStav, string> = {
  PROSLE: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-300 dark:border-red-800',
  BRZY: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800',
  OK: 'bg-green-50 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-300 dark:border-green-800',
}
