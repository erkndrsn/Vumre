import { addDataAndFileToRequest, APIError, type Endpoint, type PayloadRequest } from 'payload'

import { isAdmin, isAgency, requireUser } from './access'

/**
 * Pasaport onayı: acente pasaportu onaylar ya da gerekçesiyle sorun bildirir; admin sorunlu
 * pasaportu yeniden ister. Yeni pasaport yüklenince yeni kayıt "Onay bekliyor" olarak başlar.
 */
export type PassportStatus = 'pending' | 'approved' | 'reported' | 'requested'
export type PassportReviewAction = 'approve' | 'report' | 'request'

/** Bu bayrakla yapılan güncellemeler dokümanın bölge denetimine takılmaz. */
export const PASSPORT_REVIEW_CONTEXT = 'passportReview'

export interface PassportReview {
  id: number | string
  status: PassportStatus
  note: string | null
  reviewedAt: string | null
  requestedAt: string | null
}

const NOTE_MAX = 500

const badRequest = (message: string) => new APIError(message, 400, null, true)

/** Gövde: `{ id, action: 'approve' | 'report' | 'request', note? }` */
export async function reviewPassport(
  req: PayloadRequest,
  body: { id?: unknown; action?: unknown; note?: unknown },
): Promise<PassportReview> {
  const action = body.action as PassportReviewAction
  if (!['approve', 'report', 'request'].includes(action)) throw badRequest('Geçersiz işlem.')
  // Onay ve sorun bildirimi acentenin, yeniden isteme adminin işidir.
  requireUser(req, (user) =>
    action === 'request' ? isAdmin(user) : isAgency(user) || isAdmin(user),
  )

  const id = typeof body.id === 'number' || typeof body.id === 'string' ? body.id : null
  const doc = id
    ? await req.payload
        .findByID({ collection: 'pilgrim-documents', id, depth: 0, req })
        .catch(() => null)
    : null
  if (!doc || doc.kind !== 'idCard') throw new APIError('Pasaport bulunamadı.', 404, null, true)

  const note = typeof body.note === 'string' ? body.note.trim().slice(0, NOTE_MAX) : ''
  const now = new Date().toISOString()
  let data: {
    reviewStatus: PassportStatus
    reviewNote?: string | null
    reviewedAt?: string | null
    requestedAt: string | null
  }
  if (action === 'approve') {
    data = { reviewStatus: 'approved', reviewNote: null, reviewedAt: now, requestedAt: null }
  } else if (action === 'report') {
    if (!note) throw badRequest('Pasaportun sorununu yazın.')
    data = { reviewStatus: 'reported', reviewNote: note, reviewedAt: now, requestedAt: null }
  } else {
    // Admin acentenin notunu korur; kendisi not yazarsa onunla değiştirir.
    data = { reviewStatus: 'requested', requestedAt: now, ...(note ? { reviewNote: note } : {}) }
  }

  const updated = await req.payload.update({
    collection: 'pilgrim-documents',
    id: doc.id,
    data,
    depth: 0,
    context: { [PASSPORT_REVIEW_CONTEXT]: true },
    req,
  })
  return toReview(updated)
}

export function toReview(doc: {
  id: number | string
  reviewStatus?: PassportStatus | null
  reviewNote?: string | null
  reviewedAt?: string | null
  requestedAt?: string | null
}): PassportReview {
  return {
    id: doc.id,
    status: doc.reviewStatus ?? 'pending',
    note: doc.reviewNote ?? null,
    reviewedAt: doc.reviewedAt ?? null,
    requestedAt: doc.requestedAt ?? null,
  }
}

export const passportReviewEndpoint: Endpoint = {
  path: '/review',
  method: 'post',
  handler: async (req) => {
    requireUser(req, (user) => isAgency(user) || isAdmin(user))
    await addDataAndFileToRequest(req)
    return Response.json(await reviewPassport(req, req.data ?? {}))
  },
}
