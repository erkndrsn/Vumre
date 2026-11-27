import { describe, expect, it } from 'vitest'
import type { IdCard, PassportStatus } from '@/types/payload'
import { countPassports } from '../passports'

const card = (status: PassportStatus): IdCard => ({
  id: 1,
  url: '/x.png',
  thumbnailUrl: null,
  mimeType: 'image/png',
  status,
  note: null,
  reviewedAt: null,
  requestedAt: null,
})

describe('countPassports', () => {
  it('pasaportları duruma göre, olmayanları eksik sayar', () => {
    expect(
      countPassports([card('pending'), card('approved'), card('approved'), card('reported'), null]),
    ).toEqual({ pending: 1, approved: 2, reported: 1, requested: 0, missing: 1 })
  })
})
