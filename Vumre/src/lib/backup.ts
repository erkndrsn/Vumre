import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import archiver from 'archiver'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { finished, Readable } from 'node:stream'
import type { Endpoint, Payload } from 'payload'
import { requireAdmin } from './access'

/**
 * Veritabanının tutarlı bir kopyasını geçici dosyaya yazar ve yolunu döner.
 * `VACUUM INTO` uygulama çalışırken de güvenlidir: tek bir okuma transaction'ında WAL'daki
 * son yazmalar dahil anlık görüntü alır; .db dosyasını doğrudan kopyalamak ise -wal'daki
 * henüz işlenmemiş kayıtları kaçırır veya yarım yazılmış sayfa yakalayabilir.
 */
export async function snapshotDatabase(payload: Payload): Promise<string> {
  const target = path.join(os.tmpdir(), `vumre-backup-${randomUUID()}.db`)
  const literal = target.replace(/\\/g, '/').replace(/'/g, "''")
  await (payload.db as unknown as SQLiteAdapter).client.execute(`VACUUM INTO '${literal}'`)
  return target
}

/** Yükleme koleksiyonlarının (pasaport, dekont, medya) diskteki klasörleri ve zip içindeki adları. */
function uploadDirs(payload: Payload) {
  const cwd = process.cwd()
  const dirs = new Map<string, string>()
  for (const collection of payload.config.collections) {
    if (!collection.upload) continue
    const staticDir = collection.upload.staticDir || collection.slug
    const abs = path.resolve(cwd, staticDir)
    const rel = path.relative(cwd, abs)
    const name =
      rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : `uploads/${collection.slug}`
    dirs.set(abs, name.split(path.sep).join('/'))
  }
  return [...dirs].filter(([abs]) => fs.existsSync(abs))
}

function timestamp(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}`
  )
}

const RESTORE_NOTE = `Vumre yedeği

vumre.db      SQLite veritabanı (tüm kayıtlar)
uploads/...   Umreci pasaportları / dokümanları ve tahsilat dekontları
media/        Medya dosyaları (varsa)

Geri yükleme (sunucuda, C:\\apps\\Vumre):
  1. pm2 stop vumre
  2. Mevcut vumre.db, vumre.db-wal, vumre.db-shm dosyalarını kenara taşıyın.
  3. Bu yedekteki vumre.db'yi ve klasörleri uygulama klasörüne kopyalayın.
  4. pm2 start vumre
`

/**
 * GET /api/backup          → yalnızca veritabanı (.db)
 * GET /api/backup?files=1  → veritabanı + yüklenen dosyalar (.zip)
 * Yalnızca admin. Dosyalar akış olarak gönderilir; geçici veritabanı kopyası sonra silinir.
 */
export const backupEndpoint: Endpoint = {
  path: '/backup',
  method: 'get',
  handler: async (req) => {
    requireAdmin(req)
    const withFiles = req.searchParams.get('files') === '1'
    const dbFile = await snapshotDatabase(req.payload)
    const cleanup = () => fs.rm(dbFile, { force: true }, () => {})
    const base = `vumre-yedek-${timestamp()}`

    if (!withFiles) {
      const stream = fs.createReadStream(dbFile)
      finished(stream, cleanup)
      return new Response(Readable.toWeb(stream) as ReadableStream, {
        headers: {
          'Content-Type': 'application/vnd.sqlite3',
          'Content-Length': String(fs.statSync(dbFile).size),
          'Content-Disposition': `attachment; filename="${base}.db"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    const archive = archiver('zip', { zlib: { level: 6 } })
    finished(archive, cleanup)
    archive.on('warning', (err) => req.payload.logger.warn({ err }, 'Yedek: dosya atlandı'))
    archive.on('error', (err) => req.payload.logger.error({ err }, 'Yedek zip hatası'))
    archive.file(dbFile, { name: 'vumre.db' })
    for (const [abs, name] of uploadDirs(req.payload)) archive.directory(abs, name)
    archive.append(RESTORE_NOTE, { name: 'OKU-BENI.txt' })
    void archive.finalize()

    return new Response(Readable.toWeb(archive) as ReadableStream, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${base}.zip"`,
        'Cache-Control': 'no-store',
      },
    })
  },
}
