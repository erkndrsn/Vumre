import path from 'path'
import { fileURLToPath } from 'url'
import { ValidationError, type CollectionConfig } from 'payload'

import {
  adminOnlyField,
  adminOrManagedRegion,
  isAdmin,
  isAgency,
  managedRegionIds,
} from '../lib/access'
import { PASSPORT_REVIEW_CONTEXT, passportReviewEndpoint } from '../lib/passportReview'
import { relationId } from '../lib/rooms'

const dirname = path.dirname(fileURLToPath(import.meta.url))

/** Umreci başına yalnızca bir tane tutulan doküman türleri. */
const SINGLE_KINDS: string[] = ['idCard', 'visa']

/**
 * Umrecinin pasaport resmi, vizesi ve diğer dokümanları (sağlık raporu vb.). Pasaport `kind:
 * 'idCard'`, vize `kind: 'visa'` olarak tutulur; ikisinden de umreci başına bir tane olur. Kişisel veri olduğu için Media'nın aksine herkese açık değildir:
 * dosyayı yalnızca admin ve umrecinin bölgesinden sorumlu bölge yöneticisi görebilir. Acente
 * yalnızca pasaportları görür; onaylar ya da sorun bildirir (bkz. src/lib/passportReview.ts).
 */
export const PilgrimDocuments: CollectionConfig = {
  slug: 'pilgrim-documents',
  labels: { singular: 'Umreci dokümanı', plural: 'Umreci dokümanları' },
  access: {
    read: (args) =>
      isAgency(args.req.user)
        ? { kind: { equals: 'idCard' } }
        : adminOrManagedRegion('pilgrim.region')(args),
    update: adminOrManagedRegion('pilgrim.region'),
    delete: adminOrManagedRegion('pilgrim.region'),
    // Seçilen umrecinin yöneticinin bölgesinde olduğu beforeChange'de denetlenir.
    create: ({ req }) => isAdmin(req.user) || managedRegionIds(req.user).length > 0,
  },
  admin: {
    group: 'Konaklama',
    useAsTitle: 'filename',
    defaultColumns: ['filename', 'pilgrim', 'kind', 'note', 'createdAt'],
  },
  defaultSort: '-createdAt',
  endpoints: [passportReviewEndpoint],
  upload: {
    staticDir: path.resolve(dirname, '../../uploads/pilgrim-documents'),
    mimeTypes: ['image/*', 'application/pdf'],
    imageSizes: [{ name: 'thumbnail', width: 480, withoutEnlargement: true }],
    adminThumbnail: 'thumbnail',
  },
  fields: [
    {
      name: 'pilgrim',
      label: 'Umreci',
      type: 'relationship',
      relationTo: 'pilgrims',
      required: true,
      index: true,
    },
    {
      name: 'kind',
      label: 'Tür',
      type: 'select',
      required: true,
      defaultValue: 'other',
      options: [
        { label: 'Pasaport', value: 'idCard' },
        { label: 'Vize', value: 'visa' },
        { label: 'Diğer doküman', value: 'other' },
      ],
    },
    { name: 'note', label: 'Açıklama', type: 'text' },
    // Pasaport onayı. Yalnızca inceleme endpoint'i (ve admin) yazar; yeni pasaport yüklenince yeni
    // kayıt açıldığı için durum yeniden "Onay bekliyor" olur.
    {
      name: 'reviewStatus',
      label: 'Onay durumu',
      type: 'select',
      defaultValue: 'pending',
      index: true,
      options: [
        { label: 'Onay bekliyor', value: 'pending' },
        { label: 'Onaylı', value: 'approved' },
        { label: 'Sorunlu', value: 'reported' },
        { label: 'Yeniden istendi', value: 'requested' },
      ],
      access: { create: adminOnlyField, update: adminOnlyField },
      admin: {
        position: 'sidebar',
        condition: (data) => data?.kind === 'idCard',
        description:
          'Acente pasaportu onaylar ya da sorun bildirir; admin sorunlu pasaportu yeniden ister.',
      },
    },
    {
      name: 'reviewNote',
      label: 'Bildirilen sorun',
      type: 'textarea',
      access: { create: adminOnlyField, update: adminOnlyField },
      admin: { position: 'sidebar', condition: (data) => data?.kind === 'idCard' },
    },
    {
      name: 'reviewedAt',
      label: 'Acentenin inceleme tarihi',
      type: 'date',
      access: { create: adminOnlyField, update: adminOnlyField },
      admin: {
        position: 'sidebar',
        readOnly: true,
        condition: (data) => data?.kind === 'idCard',
        date: { pickerAppearance: 'dayAndTime' },
      },
    },
    {
      name: 'requestedAt',
      label: 'Yeniden istenme tarihi',
      type: 'date',
      access: { create: adminOnlyField, update: adminOnlyField },
      admin: {
        position: 'sidebar',
        readOnly: true,
        condition: (data) => data?.kind === 'idCard',
        date: { pickerAppearance: 'dayAndTime' },
      },
    },
  ],
  hooks: {
    beforeChange: [
      async ({ context, data, originalDoc, req }) => {
        // Acentenin onay/sorun bildirimi bölge denetimine takılmaz; yetkiyi endpoint denetler.
        if (!req.user || isAdmin(req.user) || context[PASSPORT_REVIEW_CONTEXT]) return data
        const pilgrimId = relationId(data.pilgrim ?? originalDoc?.pilgrim)
        const pilgrim = pilgrimId
          ? await req.payload
              .findByID({ collection: 'pilgrims', id: pilgrimId, depth: 0, req })
              .catch(() => null)
          : null
        const regionId = relationId(pilgrim?.region)
        if (!managedRegionIds(req.user).some((id) => String(id) === String(regionId))) {
          throw new ValidationError({
            collection: 'pilgrim-documents',
            errors: [
              {
                path: 'pilgrim',
                message:
                  'Yalnızca sorumlu olduğunuz bölgelerdeki umrecilere doküman ekleyebilirsiniz.',
              },
            ],
          })
        }
        return data
      },
    ],
    afterChange: [
      // Her umrecinin tek pasaportu ve tek vizesi olur; yenisi yüklenince eskisi (dosyasıyla) silinir.
      async ({ doc, req }) => {
        if (!SINGLE_KINDS.includes(doc.kind)) return doc
        await req.payload.delete({
          collection: 'pilgrim-documents',
          where: {
            pilgrim: { equals: relationId(doc.pilgrim) },
            kind: { equals: doc.kind },
            id: { not_equals: doc.id },
          },
          req,
        })
        return doc
      },
    ],
  },
}
