import type {
  IdCard,
  PassportReview,
  PassportReviewAction,
  PilgrimDocument,
  PilgrimDocumentKind,
} from '@/types/payload'
import { request } from './client'
import { create, find, remove } from './collections'

/**
 * Okunabilen tüm pasaportlar onay durumlarıyla, umreci id'sine göre. Her umrecinin en fazla bir
 * pasaportu olur. `url` dosya adından hesaplandığı için `filename` da seçilmeli.
 */
export async function listIdCards() {
  const res = await find<PilgrimDocument>('pilgrim-documents', {
    limit: 0,
    depth: 0,
    where: { kind: { equals: 'idCard' } },
    select: {
      pilgrim: true,
      filename: true,
      url: true,
      mimeType: true,
      sizes: true,
      reviewStatus: true,
      reviewNote: true,
      reviewedAt: true,
      requestedAt: true,
    },
  })
  const map = new Map<number, IdCard>()
  for (const d of res.docs) {
    if (!d.url) continue
    const pilgrim = typeof d.pilgrim === 'object' ? d.pilgrim.id : d.pilgrim
    map.set(pilgrim, {
      id: d.id,
      url: d.url,
      thumbnailUrl: d.sizes?.thumbnail?.url ?? null,
      mimeType: d.mimeType ?? null,
      status: d.reviewStatus ?? 'pending',
      note: d.reviewNote ?? null,
      reviewedAt: d.reviewedAt ?? null,
      requestedAt: d.requestedAt ?? null,
    })
  }
  return map
}

/** Acente onaylar / sorun bildirir (`note` zorunlu); admin yeniden ister. */
export function reviewPassport(id: number, action: PassportReviewAction, note?: string) {
  return request<PassportReview>('/pilgrim-documents/review', {
    method: 'POST',
    body: { id, action, note },
  })
}

export async function listDocuments(pilgrim: number) {
  const res = await find<PilgrimDocument>('pilgrim-documents', {
    limit: 0,
    depth: 0,
    sort: '-createdAt',
    where: { pilgrim: { equals: pilgrim } },
  })
  return res.docs
}

/** Dosyayı Payload'un beklediği multipart biçimde (`file` + `_payload`) yükler. */
export function uploadDocument(
  pilgrim: number,
  kind: PilgrimDocumentKind,
  file: File,
  note?: string | null,
) {
  const body = new FormData()
  body.append('file', file)
  body.append('_payload', JSON.stringify({ pilgrim, kind, note: note || null }))
  return create<PilgrimDocument>('pilgrim-documents', body)
}

export function removeDocument(id: number) {
  return remove('pilgrim-documents', id)
}
