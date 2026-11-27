// @vitest-environment node
import { createLocalReq, getPayload, Payload, type PayloadRequest } from 'payload'
import config from '@/payload.config'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { agencyPilgrimsEndpoint, type AgencyPilgrim } from '@/lib/agency'
import { passportReviewEndpoint, reviewPassport } from '@/lib/passportReview'

let payload: Payload
let agencyReq: PayloadRequest
let adminReq: PayloadRequest
let managerReq: PayloadRequest
let regionId: number
let pilgrimId: number
let passportId: number
let otherDocId: number
const suffix = Date.now().toString(36)
const created: { collection: 'pilgrims' | 'regions' | 'users'; id: number }[] = []

// 1x1 PNG
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const file = (name: string) => ({ data: png, mimetype: 'image/png', name, size: png.length })

const passport = () =>
  payload.findByID({ collection: 'pilgrim-documents', id: passportId, depth: 0 })

async function userReq(role: 'admin' | 'agency') {
  const user = await payload.create({
    collection: 'users',
    data: { username: `pasaport-${role}-${suffix}`, password: 'test-1234', role },
  })
  created.push({ collection: 'users', id: user.id })
  return createLocalReq({ user: { ...user, collection: 'users' } }, payload)
}

describe('Pasaport onayı', () => {
  beforeAll(async () => {
    payload = await getPayload({ config: await config })

    const region = await payload.create({
      collection: 'regions',
      data: { name: `Pasaport Bölge ${suffix}` },
    })
    regionId = region.id
    created.push({ collection: 'regions', id: region.id })

    const pilgrim = await payload.create({
      collection: 'pilgrims',
      data: { firstName: 'Pasaportlu', lastName: 'Umreci', gender: 'male', region: regionId },
    })
    pilgrimId = pilgrim.id
    created.push({ collection: 'pilgrims', id: pilgrim.id })

    const doc = await payload.create({
      collection: 'pilgrim-documents',
      data: { pilgrim: pilgrimId, kind: 'idCard' },
      file: file(`pasaport-${suffix}.png`),
    })
    passportId = doc.id
    const other = await payload.create({
      collection: 'pilgrim-documents',
      data: { pilgrim: pilgrimId, kind: 'other' },
      file: file(`pasaport-diger-${suffix}.png`),
    })
    otherDocId = other.id

    agencyReq = await userReq('agency')
    adminReq = await userReq('admin')
    managerReq = await createLocalReq(
      {
        user: { id: -1, role: 'regionManager', regions: [regionId], collection: 'users' } as never,
      },
      payload,
    )
  })

  afterAll(async () => {
    // Umreci silinince dokümanları da silinir.
    for (const collection of ['pilgrims', 'users', 'regions'] as const) {
      for (const item of created.filter((c) => c.collection === collection)) {
        await payload.delete({ collection, id: item.id }).catch(() => undefined)
      }
    }
  })

  it('yeni pasaport onay bekler ve acente listesinde durumuyla görünür', async () => {
    expect((await passport()).reviewStatus).toBe('pending')

    const res = await agencyPilgrimsEndpoint.handler(agencyReq)
    const list = (await res.json()) as AgencyPilgrim[]
    expect(list.find((p) => p.id === pilgrimId)?.idCard).toMatchObject({
      id: passportId,
      status: 'pending',
      note: null,
    })
  })

  it('bölge yöneticisi onay durumunu değiştiremez', async () => {
    await payload.update({
      collection: 'pilgrim-documents',
      id: passportId,
      data: { reviewStatus: 'approved', reviewNote: 'kendim onayladım' },
      req: managerReq,
      overrideAccess: false,
    })
    expect(await passport()).toMatchObject({ reviewStatus: 'pending', reviewNote: null })

    await expect(reviewPassport(managerReq, { id: passportId, action: 'approve' })).rejects.toThrow(
      'yetkiniz yok',
    )
  })

  it('bölge yöneticisinin yüklediği pasaport onaylı başlayamaz', async () => {
    const doc = await payload.create({
      collection: 'pilgrim-documents',
      data: { pilgrim: pilgrimId, kind: 'other', reviewStatus: 'approved' },
      file: file(`pasaport-yonetici-${suffix}.png`),
      req: managerReq,
      overrideAccess: false,
    })
    expect(doc.reviewStatus).toBe('pending')
    await payload.delete({ collection: 'pilgrim-documents', id: doc.id })
  })

  it('acente sorunu yazmadan bildiremez, yazınca pasaport sorunlu olur', async () => {
    await expect(
      reviewPassport(agencyReq, { id: passportId, action: 'report', note: '   ' }),
    ).rejects.toThrow('sorununu yazın')

    const review = await reviewPassport(agencyReq, {
      id: passportId,
      action: 'report',
      note: '  Fotoğraf bulanık  ',
    })
    expect(review).toMatchObject({ status: 'reported', note: 'Fotoğraf bulanık' })
    expect(review.reviewedAt).toBeTruthy()
  })

  it('acente yeniden isteyemez; admin ister ve acentenin notu korunur', async () => {
    await expect(reviewPassport(agencyReq, { id: passportId, action: 'request' })).rejects.toThrow(
      'yetkiniz yok',
    )

    const review = await reviewPassport(adminReq, { id: passportId, action: 'request' })
    expect(review).toMatchObject({ status: 'requested', note: 'Fotoğraf bulanık' })
    expect(review.requestedAt).toBeTruthy()
  })

  it('acente onaylayınca not ve talep temizlenir', async () => {
    const review = await reviewPassport(agencyReq, { id: passportId, action: 'approve' })
    expect(review).toMatchObject({ status: 'approved', note: null, requestedAt: null })
  })

  it('yalnızca pasaport incelenir; geçersiz işlem reddedilir', async () => {
    await expect(reviewPassport(agencyReq, { id: otherDocId, action: 'approve' })).rejects.toThrow(
      'Pasaport bulunamadı',
    )
    await expect(reviewPassport(agencyReq, { id: 999999999, action: 'approve' })).rejects.toThrow(
      'Pasaport bulunamadı',
    )
    await expect(reviewPassport(agencyReq, { id: passportId, action: 'delete' })).rejects.toThrow(
      'Geçersiz',
    )
  })

  it('endpoint giriş yapmamışa ve bölge yöneticisine kapalı', async () => {
    const anon = await createLocalReq({}, payload)
    await expect(
      Promise.resolve().then(() => passportReviewEndpoint.handler(anon)),
    ).rejects.toThrow('giriş')
    await expect(
      Promise.resolve().then(() => passportReviewEndpoint.handler(managerReq)),
    ).rejects.toThrow('yetkiniz yok')
  })

  it('yeni pasaport yüklenince eskisinin yerine onay bekleyen kayıt gelir', async () => {
    await reviewPassport(agencyReq, { id: passportId, action: 'report', note: 'Süresi dolmuş' })
    const fresh = await payload.create({
      collection: 'pilgrim-documents',
      data: { pilgrim: pilgrimId, kind: 'idCard' },
      file: file(`pasaport-yeni-${suffix}.png`),
    })
    expect(fresh.reviewStatus).toBe('pending')
    expect(fresh.reviewNote ?? null).toBeNull()

    const { docs } = await payload.find({
      collection: 'pilgrim-documents',
      where: { pilgrim: { equals: pilgrimId }, kind: { equals: 'idCard' } },
      depth: 0,
    })
    expect(docs.map((d) => d.id)).toEqual([fresh.id])
  })
})
