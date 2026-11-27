import type { IdCard, PassportStatus } from '@/types/payload'

export const PASSPORT_STATUSES: PassportStatus[] = ['pending', 'approved', 'reported', 'requested']

export const PASSPORT_STATUS_LABELS: Record<PassportStatus, string> = {
  pending: 'Onay bekliyor',
  approved: 'Onaylı',
  reported: 'Sorunlu',
  requested: 'Yeniden istendi',
}

/** Rozet sınıfları (src/assets/main.css). */
export const PASSPORT_STATUS_BADGES: Record<PassportStatus, string> = {
  pending: 'badge-warning',
  approved: 'badge-success',
  reported: 'badge-error',
  requested: 'badge-info',
}

/** Sorun bildirirken tek tıkla seçilen hazır gerekçeler. */
export const PASSPORT_REPORT_REASONS = [
  'Görüntü bulanık, okunmuyor',
  'Sayfa eksik ya da kesik',
  'Pasaportun süresi dolmuş veya yakında doluyor',
  'Bilgiler kişiyle uyuşmuyor',
  'Pasaport değil, yanlış belge',
]

/** Pasaportların duruma göre sayısı; pasaportu olmayanlar `missing`. */
export function countPassports(cards: (IdCard | null | undefined)[]) {
  const counts: Record<PassportStatus | 'missing', number> = {
    pending: 0,
    approved: 0,
    reported: 0,
    requested: 0,
    missing: 0,
  }
  for (const card of cards) counts[card ? card.status : 'missing']++
  return counts
}
