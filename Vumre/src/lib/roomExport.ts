import ExcelJS from 'exceljs'
import type { Endpoint, PayloadRequest } from 'payload'

import { requireUser } from './access'
import { canViewBoard, getRoomBoard, type BoardPilgrim, type BoardRoom } from './roomBoard'

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const GENDER_LABELS: Record<string, string> = { male: 'Erkek', female: 'Kadın' }

const trCompare = (a: string, b: string) => a.localeCompare(b, 'tr', { sensitivity: 'base' })
/** "A-2" "A-10"dan önce gelsin diye oda numaraları sayısal karşılaştırılır. */
const roomCompare = (a: string, b: string) =>
  a.localeCompare(b, 'tr', { sensitivity: 'base', numeric: true })

interface Column<T> {
  header: string
  width: number
  numFmt?: string
  value: (row: T, index: number) => ExcelJS.CellValue
}

// Yerleşim listesi yalnızca kimin hangi odada kaldığını gösterir.
const PERSON_COLUMNS: Column<BoardPilgrim>[] = [
  { header: 'Ad Soyad', width: 28, value: (p) => p.fullName },
  { header: 'Cinsiyet', width: 10, value: (p) => GENDER_LABELS[p.gender] ?? null },
  { header: 'Yaş', width: 8, value: (p) => (p.infant ? 'Bebek' : p.age) },
]

function addSheet<T>(
  workbook: ExcelJS.Workbook,
  name: string,
  columns: Column<T>[],
  rows: T[],
  styleRow?: (row: ExcelJS.Row, item: T, index: number) => void,
) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
  sheet.columns = columns.map((c) => ({
    header: c.header,
    width: c.width,
    style: c.numFmt ? { numFmt: c.numFmt } : {},
  }))
  const header = sheet.getRow(1)
  header.font = { bold: true }
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } }
    cell.numFmt = 'General'
  })
  rows.forEach((item, i) => {
    const row = sheet.addRow(columns.map((c) => c.value(item, i)))
    styleRow?.(row, item, i)
  })
  if (rows.length) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } }
  }
  return sheet
}

interface RoomRow {
  room: BoardRoom
  pilgrim: BoardPilgrim | null
  /** Odanın ilk satırı; oda grupları arasına çizgi çekilir. */
  first: boolean
  /** Oda sırası; dönüşümlü zemin rengi için. */
  roomIndex: number
}

/**
 * Oda yerleşimini Excel'e yazar. "Oda Yerleşimi" sayfasında her kişi bir satırdır; oda bilgisi
 * süzme ve sıralama bozulmasın diye her satırda tekrarlanır, boş odalar tek satırla listelenir.
 * Odaya yerleşmemiş kişiler "Odasız" sayfasındadır. Veri panoyla aynı kaynaktan gelir.
 */
export async function buildRoomExport(req: PayloadRequest): Promise<ArrayBuffer> {
  const board = await getRoomBoard(req)

  const byRoom = new Map<string, BoardPilgrim[]>()
  const unassigned: BoardPilgrim[] = []
  for (const p of [...board.pilgrims].sort((a, b) => trCompare(a.fullName, b.fullName))) {
    if (p.room === null) {
      unassigned.push(p)
      continue
    }
    const key = String(p.room)
    byRoom.set(key, [...(byRoom.get(key) ?? []), p])
  }

  const rooms = [...board.rooms].sort((a, b) => roomCompare(a.roomNumber, b.roomNumber))
  const rows: RoomRow[] = []
  rooms.forEach((room, roomIndex) => {
    const occupants = byRoom.get(String(room.id)) ?? []
    if (!occupants.length) {
      rows.push({ room, pilgrim: null, first: true, roomIndex })
      return
    }
    occupants.forEach((pilgrim, i) => {
      rows.push({ room, pilgrim, first: i === 0, roomIndex })
    })
  })

  const pilgrimCell = (fn: Column<BoardPilgrim>['value']) => (r: RoomRow, i: number) =>
    r.pilgrim ? fn(r.pilgrim, i) : null
  const roomColumns: Column<RoomRow>[] = [
    { header: 'Oda No', width: 10, numFmt: '@', value: (r) => r.room.roomNumber },
    { header: 'Oda Tipi', width: 18, value: (r) => r.room.roomType?.name ?? null },
    {
      header: 'Durum',
      width: 9,
      value: (r) => (r.room.active && r.room.roomType?.active !== false ? null : 'Pasif'),
    },
    ...PERSON_COLUMNS.map((c) => ({ ...c, value: pilgrimCell(c.value) })),
  ]

  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Vumre'
  // Odalar beyaz / açık mavi dönüşümlü boyanır ve her oda üstten belirgin bir çizgiyle ayrılır.
  addSheet(workbook, 'Oda Yerleşimi', roomColumns, rows, (row, r) => {
    for (let col = 1; col <= roomColumns.length; col++) {
      const cell = row.getCell(col)
      if (r.roomIndex % 2) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBDD7EE' } }
      }
      if (r.first) cell.border = { top: { style: 'medium', color: { argb: 'FF4B5563' } } }
    }
  })

  const unassignedColumns: Column<BoardPilgrim>[] = [
    { header: 'Sıra', width: 6, value: (_, i) => i + 1 },
    ...PERSON_COLUMNS,
  ]
  addSheet(workbook, 'Odasız', unassignedColumns, unassigned)

  return workbook.xlsx.writeBuffer() as Promise<ArrayBuffer>
}

export const exportRoomsEndpoint: Endpoint = {
  path: '/export',
  method: 'get',
  handler: async (req) => {
    // Panoyu görebilen herkes yerleşimi indirebilir.
    requireUser(req, canViewBoard)
    const buffer = await buildRoomExport(req)
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    return new Response(buffer, {
      headers: {
        'Content-Type': XLSX_MIME,
        'Content-Disposition': `attachment; filename="oda-yerlesimi-${day}.xlsx"`,
      },
    })
  },
}
