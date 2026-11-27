<script setup lang="ts">
// Pasaportlar: büyük kartlarda pasaport, altında ad soyad. Acente onaylar ya da sorun bildirir;
// admin sorunlu pasaportları görür ve yeniden ister (bölge yöneticisi umreci sayfasında görür).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { listAgencyPilgrims } from '@/api/agency'
import { reviewPassport } from '@/api/pilgrimDocuments'
import { useAuthStore } from '@/stores/auth'
import type { AgencyPilgrim, IdCard, PassportReviewAction, PassportStatus } from '@/types/payload'
import { formatDate } from '@/utils/accommodation'
import {
  countPassports,
  PASSPORT_REPORT_REASONS,
  PASSPORT_STATUS_BADGES,
  PASSPORT_STATUS_LABELS,
  PASSPORT_STATUSES,
} from '@/utils/passports'

type WithCard = AgencyPilgrim & { idCard: IdCard }
type StatusFilter = 'all' | PassportStatus

const NO_FLIGHT = 'none'

const auth = useAuthStore()
const route = useRoute()
/** Onay ve sorun bildirimi acentenin, yeniden isteme adminin işidir. */
const canReview = computed(() => auth.isAgency)
const canRequest = computed(() => auth.isAdmin)

const queryStatus = PASSPORT_STATUSES.find((s) => s === route.query.durum) ?? null

const items = ref<AgencyPilgrim[]>([])
const loaded = ref(false)
const loading = ref(false)
const error = ref('')
const search = ref('')
const flightPointFilter = ref('')
const statusFilter = ref<StatusFilter>(queryStatus ?? 'all')
/** İşlemi süren pasaportun id'si. */
const busy = ref<number | null>(null)
const viewing = ref<WithCard | null>(null)
const reporting = ref<WithCard | null>(null)
const reportNote = ref('')
const noteInput = ref<HTMLTextAreaElement | null>(null)

const num = new Intl.NumberFormat('tr-TR')
const fold = (s: string) => s.toLocaleLowerCase('tr').trim()
const fullName = (p: AgencyPilgrim) => `${p.firstName} ${p.lastName}`
const isImage = (c: IdCard) => !!c.mimeType?.startsWith('image/')
const compareText = (a: string, b: string) =>
  a.localeCompare(b, 'tr', { numeric: true, sensitivity: 'base' })

const withCard = computed(() =>
  items.value
    .filter((p): p is WithCard => !!p.idCard)
    .sort((a, b) => compareText(a.lastName, b.lastName) || compareText(a.firstName, b.firstName)),
)
const counts = computed(() => countPassports(items.value.map((p) => p.idCard)))

/** Uçuş noktası seçenekleri, pasaportu yüklü kişi sayılarıyla; seçilmemişler en sonda. */
const flightPoints = computed(() => {
  const map = new Map<string, { key: string; name: string; count: number }>()
  for (const p of withCard.value) {
    const key = p.flightPoint ? String(p.flightPoint.id) : NO_FLIGHT
    const entry = map.get(key) ?? {
      key,
      name: p.flightPoint?.name ?? 'Uçuş noktası seçilmemiş',
      count: 0,
    }
    entry.count++
    map.set(key, entry)
  }
  return [...map.values()].sort(
    (a, b) =>
      Number(a.key === NO_FLIGHT) - Number(b.key === NO_FLIGHT) || compareText(a.name, b.name),
  )
})

/** Arama ve uçuş noktasına uyanlar; durum sekmelerindeki sayılar bunlardan. */
const matching = computed(() => {
  const q = fold(search.value)
  return withCard.value.filter((p) => {
    if (q && !fold(fullName(p)).includes(q) && !fold(p.roomNumber ?? '').includes(q)) return false
    if (flightPointFilter.value) {
      const key = p.flightPoint ? String(p.flightPoint.id) : NO_FLIGHT
      if (key !== flightPointFilter.value) return false
    }
    return true
  })
})
const statusCounts = computed(() => countPassports(matching.value.map((p) => p.idCard)))
const statusTabs = computed(() => [
  { key: 'all' as const, label: 'Tümü', count: matching.value.length },
  ...PASSPORT_STATUSES.map((s) => ({
    key: s,
    label: PASSPORT_STATUS_LABELS[s],
    count: statusCounts.value[s],
  })),
])

const filtered = computed(() =>
  statusFilter.value === 'all'
    ? matching.value
    : matching.value.filter((p) => p.idCard.status === statusFilter.value),
)

const hasFilters = computed(
  () => !!search.value || !!flightPointFilter.value || statusFilter.value !== 'all',
)

function clearFilters() {
  search.value = ''
  flightPointFilter.value = ''
  statusFilter.value = 'all'
}

/** Açılışta acente onay bekleyenlerden, admin sorunlulardan başlar (bağlantıda durum yoksa). */
function pickDefaultStatus() {
  if (queryStatus) return
  const start: PassportStatus | null = canReview.value
    ? 'pending'
    : canRequest.value
      ? 'reported'
      : null
  if (start && counts.value[start]) statusFilter.value = start
}

const canApprove = (p: WithCard) =>
  canReview.value && (p.idCard.status === 'pending' || p.idCard.status === 'reported')
const canReport = (p: WithCard) =>
  canReview.value && (p.idCard.status === 'pending' || p.idCard.status === 'approved')
const canRequestAgain = (p: WithCard) => canRequest.value && p.idCard.status === 'reported'

function show(p: WithCard) {
  if (isImage(p.idCard)) viewing.value = p
  else window.open(p.idCard.url, '_blank', 'noopener')
}

/** Listede (yalnızca görseller) `p`'den `delta` sonraki kişi; tek kişiyse null. */
function neighbour(p: WithCard, delta: number) {
  const list = filtered.value.filter((x) => isImage(x.idCard))
  const i = list.findIndex((x) => x.id === p.id)
  if (i < 0 || list.length < 2) return null
  return list[(i + delta + list.length) % list.length] ?? null
}

function step(delta: number) {
  if (viewing.value) viewing.value = neighbour(viewing.value, delta) ?? viewing.value
}

async function act(p: WithCard, action: PassportReviewAction, note?: string) {
  busy.value = p.idCard.id
  error.value = ''
  try {
    Object.assign(p.idCard, await reviewPassport(p.idCard.id, action, note))
    return true
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'İşlem yapılamadı.'
    return false
  } finally {
    busy.value = null
  }
}

/** Büyütülmüş görünümde işlem yapılınca sıradaki pasaporta geçilir. */
async function actAndAdvance(p: WithCard, action: PassportReviewAction, note?: string) {
  const next = viewing.value?.id === p.id ? neighbour(p, 1) : undefined
  const ok = await act(p, action, note)
  if (ok && next !== undefined) viewing.value = next
  return ok
}

function approve(p: WithCard) {
  return actAndAdvance(p, 'approve')
}

function openReport(p: WithCard) {
  reporting.value = p
  reportNote.value = ''
  nextTick(() => noteInput.value?.focus())
}

async function submitReport() {
  const p = reporting.value
  const note = reportNote.value.trim()
  if (!p || !note) return
  if (await actAndAdvance(p, 'report', note)) reporting.value = null
}

function requestAgain(p: WithCard) {
  const ok = confirm(
    `${fullName(p)} için yeni pasaport istensin mi?\n` +
      'Bölge yöneticisi talebi umreci sayfasında görür; yeni pasaport yüklenince yeniden onaya düşer.',
  )
  if (ok) return actAndAdvance(p, 'request')
}

function onKey(e: KeyboardEvent) {
  if (reporting.value) {
    if (e.key === 'Escape') reporting.value = null
    return
  }
  if (e.key === 'Escape') viewing.value = null
  else if (e.key === 'ArrowRight') step(1)
  else if (e.key === 'ArrowLeft') step(-1)
}

const overlayOpen = computed(() => !!viewing.value || !!reporting.value)
watch(overlayOpen, (on) =>
  on ? window.addEventListener('keydown', onKey) : window.removeEventListener('keydown', onKey),
)
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

async function load() {
  loading.value = true
  error.value = ''
  try {
    items.value = await listAgencyPilgrims()
    if (!loaded.value) pickDefaultStatus()
    loaded.value = true
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Pasaportlar yüklenemedi.'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="passports">
    <div class="page-header">
      <div>
        <h1>Pasaportlar</h1>
        <p v-if="items.length" class="muted subtitle">
          {{ num.format(withCard.length) }} pasaport · {{ num.format(counts.approved) }} onaylı
          <template v-if="counts.pending">
            · {{ num.format(counts.pending) }} onay bekliyor
          </template>
          <template v-if="counts.reported"> · {{ num.format(counts.reported) }} sorunlu </template>
          <template v-if="counts.missing">
            · {{ num.format(counts.missing) }} umrecinin pasaportu yüklenmedi
          </template>
        </p>
      </div>
      <button class="btn btn-secondary" :disabled="loading" @click="load">
        {{ loading ? 'Yükleniyor…' : 'Yenile' }}
      </button>
    </div>

    <p v-if="canReview" class="muted intro">
      Her pasaportu kontrol edip onaylayın. Sorunlu olanı gerekçesiyle bildirin; admin yeni pasaport
      ister.
    </p>
    <p v-else-if="canRequest" class="muted intro">
      Acentenin sorun bildirdiği pasaportlar "Sorunlu" sekmesindedir. Yeniden talep edince bölge
      yöneticisi umreci sayfasında görür; yeni pasaport yüklenince yeniden onaya düşer.
    </p>

    <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div>

    <div class="card filters">
      <div class="status-tabs" role="group" aria-label="Onay durumu">
        <button
          v-for="t in statusTabs"
          :key="t.key"
          type="button"
          :class="{ on: statusFilter === t.key }"
          :aria-pressed="statusFilter === t.key"
          @click="statusFilter = t.key"
        >
          {{ t.label }} <span class="count">{{ num.format(t.count) }}</span>
        </button>
      </div>

      <div class="filter-row">
        <label class="search">
          <svg viewBox="0 0 20 20" aria-hidden="true" class="search-icon">
            <path
              d="M8.5 3a5.5 5.5 0 1 0 3.4 9.83l3.63 3.63a.75.75 0 1 0 1.06-1.06l-3.63-3.63A5.5 5.5 0 0 0 8.5 3Zm-4 5.5a4 4 0 1 1 8 0 4 4 0 0 1-8 0Z"
              fill="currentColor"
            />
          </svg>
          <input
            v-model="search"
            type="search"
            placeholder="Ad, soyad veya oda no ara"
            aria-label="Ad, soyad veya oda numarası ara"
          />
        </label>

        <select
          v-model="flightPointFilter"
          class="select"
          aria-label="Uçuş noktasına göre filtrele"
        >
          <option value="">Tüm uçuş noktaları</option>
          <option v-for="f in flightPoints" :key="f.key" :value="f.key">
            {{ f.name }} ({{ num.format(f.count) }})
          </option>
        </select>

        <button v-if="hasFilters" type="button" class="link-button" @click="clearFilters">
          Filtreleri temizle
        </button>
      </div>
    </div>

    <p v-if="loading && !items.length" class="card empty-state">Yükleniyor…</p>
    <div v-else-if="!filtered.length" class="card empty-state">
      <p>
        {{
          !withCard.length
            ? 'Henüz yüklenmiş pasaport yok.'
            : statusFilter === 'pending' && !search && !flightPointFilter
              ? 'Onay bekleyen pasaport kalmadı.'
              : statusFilter === 'reported' && !search && !flightPointFilter
                ? 'Sorunlu pasaport yok.'
                : 'Filtrelere uyan pasaport yok.'
        }}
      </p>
      <button
        v-if="hasFilters"
        type="button"
        class="btn btn-secondary btn-sm"
        @click="clearFilters"
      >
        Tüm pasaportları göster
      </button>
    </div>
    <template v-else>
      <ul class="grid">
        <li v-for="p in filtered" :key="p.id" class="pp-card">
          <button
            type="button"
            class="pp-image"
            :class="{ pdf: !isImage(p.idCard) }"
            :aria-label="`${fullName(p)} pasaportunu aç`"
            @click="show(p)"
          >
            <img v-if="isImage(p.idCard)" :src="p.idCard.url" alt="" loading="lazy" />
            <span v-else class="file-icon">
              <strong>PDF</strong>
              <span>Yeni sekmede açmak için tıklayın</span>
            </span>
          </button>
          <span class="badge status-badge" :class="PASSPORT_STATUS_BADGES[p.idCard.status]">
            {{ PASSPORT_STATUS_LABELS[p.idCard.status] }}
          </span>

          <div class="pp-body">
            <span class="name"
              >{{ p.firstName }} <strong>{{ p.lastName }}</strong></span
            >
            <span class="meta muted">
              {{ p.flightPoint?.name ?? 'Uçuş noktası seçilmemiş' }}
              <template v-if="p.roomNumber"> · Oda {{ p.roomNumber }}</template>
            </span>

            <p
              v-if="
                p.idCard.note && (p.idCard.status === 'reported' || p.idCard.status === 'requested')
              "
              class="issue"
            >
              <strong>Sorun:</strong> {{ p.idCard.note }}
            </p>
            <p v-if="p.idCard.status === 'requested'" class="muted small">
              {{ formatDate(p.idCard.requestedAt) }} tarihinde yeniden istendi; yeni pasaport
              bekleniyor.
            </p>

            <div v-if="canApprove(p) || canReport(p) || canRequest" class="pp-actions">
              <button
                v-if="canApprove(p)"
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="busy === p.idCard.id"
                @click="approve(p)"
              >
                Onayla
              </button>
              <button
                v-if="canReport(p)"
                type="button"
                class="btn btn-danger btn-sm"
                :disabled="busy === p.idCard.id"
                @click="openReport(p)"
              >
                Sorun bildir
              </button>
              <button
                v-if="canRequestAgain(p)"
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="busy === p.idCard.id"
                @click="requestAgain(p)"
              >
                Yeniden talep et
              </button>
              <RouterLink
                v-if="canRequest"
                :to="{ name: 'pilgrim-edit', params: { id: p.id } }"
                class="btn btn-secondary btn-sm"
                >Umreciye git</RouterLink
              >
            </div>
          </div>
        </li>
      </ul>
      <p class="list-footer muted">
        <template v-if="filtered.length !== withCard.length">
          {{ num.format(filtered.length) }} / {{ num.format(withCard.length) }} pasaport
          gösteriliyor
        </template>
        <template v-else>{{ num.format(withCard.length) }} pasaport</template>
      </p>
    </template>

    <Teleport to="body">
      <div
        v-if="viewing"
        class="lightbox"
        role="dialog"
        aria-modal="true"
        :aria-label="`${fullName(viewing)} pasaportu`"
        @click="viewing = null"
      >
        <img :src="viewing.idCard.url" :alt="`${fullName(viewing)} pasaportu`" @click.stop />
        <div class="lightbox-bar" @click.stop>
          <div class="lightbox-info">
            <span class="lightbox-name">{{ fullName(viewing) }}</span>
            <span class="badge" :class="PASSPORT_STATUS_BADGES[viewing.idCard.status]">
              {{ PASSPORT_STATUS_LABELS[viewing.idCard.status] }}
            </span>
            <span
              v-if="
                viewing.idCard.note &&
                (viewing.idCard.status === 'reported' || viewing.idCard.status === 'requested')
              "
              class="lightbox-issue"
              >Sorun: {{ viewing.idCard.note }}</span
            >
          </div>
          <div class="lightbox-actions">
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              aria-label="Önceki"
              @click="step(-1)"
            >
              ‹
            </button>
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              aria-label="Sonraki"
              @click="step(1)"
            >
              ›
            </button>
            <button
              v-if="canApprove(viewing)"
              type="button"
              class="btn btn-primary btn-sm"
              :disabled="busy === viewing.idCard.id"
              @click="approve(viewing)"
            >
              Onayla
            </button>
            <button
              v-if="canReport(viewing)"
              type="button"
              class="btn btn-danger btn-sm"
              :disabled="busy === viewing.idCard.id"
              @click="openReport(viewing)"
            >
              Sorun bildir
            </button>
            <button
              v-if="canRequestAgain(viewing)"
              type="button"
              class="btn btn-primary btn-sm"
              :disabled="busy === viewing.idCard.id"
              @click="requestAgain(viewing)"
            >
              Yeniden talep et
            </button>
            <a
              :href="viewing.idCard.url"
              target="_blank"
              rel="noopener"
              class="btn btn-secondary btn-sm"
              >Yeni sekmede aç</a
            >
            <button type="button" class="btn btn-secondary btn-sm" @click="viewing = null">
              Kapat
            </button>
          </div>
        </div>
      </div>

      <div v-if="reporting" class="modal-backdrop" @click.self="reporting = null">
        <form
          class="card modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-title"
          @submit.prevent="submitReport"
        >
          <h2 id="report-title">Sorun bildir</h2>
          <p class="muted">
            <strong>{{ fullName(reporting) }}</strong> pasaportundaki sorunu yazın. Admin görür ve
            yeni pasaport ister.
          </p>
          <div class="reasons" role="group" aria-label="Hazır gerekçeler">
            <button
              v-for="r in PASSPORT_REPORT_REASONS"
              :key="r"
              type="button"
              class="reason"
              :class="{ on: reportNote === r }"
              @click="reportNote = r"
            >
              {{ r }}
            </button>
          </div>
          <label class="field">
            <span>Sorun</span>
            <textarea
              ref="noteInput"
              v-model="reportNote"
              rows="3"
              maxlength="500"
              required
              placeholder="Ör. Fotoğraf sayfası bulanık, numara okunmuyor"
            />
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" @click="reporting = null">
              Vazgeç
            </button>
            <button
              type="submit"
              class="btn btn-primary"
              :disabled="!reportNote.trim() || busy === reporting.idCard.id"
            >
              {{ busy === reporting.idCard.id ? 'Gönderiliyor…' : 'Bildir' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.passports {
  max-width: 1400px;
}

.subtitle {
  margin-top: 0.25rem;
  font-size: 0.9375rem;
}

.intro {
  margin: -0.5rem 0 1rem;
  font-size: 0.9375rem;
}

.alert {
  margin-bottom: 1rem;
}

.small {
  font-size: 0.8125rem;
}

/* Filtreler */
.filters {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 0.875rem 1rem;
  margin-bottom: 1rem;
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.status-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  align-self: flex-start;
  max-width: 100%;
  padding: 0.1875rem;
  gap: 0.125rem;
  background: var(--color-hover);
  border-radius: var(--radius);
}

.status-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  height: 2rem;
  padding: 0 0.75rem;
  border: 0;
  border-radius: calc(var(--radius) - 2px);
  background: transparent;
  color: var(--color-muted);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 500;
  cursor: pointer;
}

.status-tabs button.on {
  background: var(--color-surface);
  color: var(--color-heading);
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.08);
}

.status-tabs .count {
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  color: var(--color-muted);
}

.search {
  position: relative;
  flex: 1 1 260px;
  min-width: 0;
}

.search-icon {
  position: absolute;
  left: 0.75rem;
  top: 50%;
  width: 1rem;
  height: 1rem;
  transform: translateY(-50%);
  color: var(--color-muted);
  pointer-events: none;
}

.search input,
.select {
  width: 100%;
  height: 2.375rem;
  padding: 0 0.75rem;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  color: var(--color-text);
  font: inherit;
  font-size: 0.9375rem;
}

.search input {
  padding-left: 2.25rem;
}

.select {
  flex: 0 1 240px;
  width: auto;
  min-width: 180px;
}

.search input:focus-visible,
.select:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -1px;
  border-color: transparent;
}

.link-button {
  margin-left: auto;
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-primary);
  font: inherit;
  font-size: 0.875rem;
  cursor: pointer;
}

.link-button:hover {
  text-decoration: underline;
}

.empty-state .btn {
  margin-top: 0.75rem;
}

/* Pasaport kartları */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr));
  gap: 1.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.pp-card {
  position: relative;
  display: flex;
  flex-direction: column;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  overflow: hidden;
}

.pp-image {
  display: flex;
  align-items: center;
  justify-content: center;
  /* Pasaport kimlik sayfası oranı (ID-3, 125 × 88 mm); görsel kesilmeden sığdırılır. */
  aspect-ratio: 125 / 88;
  padding: 0.5rem;
  border: 0;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-background);
  cursor: zoom-in;
}

.pp-image.pdf {
  cursor: pointer;
}

.pp-image:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.pp-image img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: calc(var(--radius) - 2px);
}

.status-badge {
  position: absolute;
  top: 0.625rem;
  right: 0.625rem;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.15);
  pointer-events: none;
}

.file-icon {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.375rem;
  color: var(--color-muted);
  font-size: 0.875rem;
}

.file-icon strong {
  font-size: 1.75rem;
  color: var(--color-heading);
}

.pp-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  padding: 0.875rem 1rem 1rem;
  text-align: center;
}

.name {
  font-size: 1.25rem;
  line-height: 1.3;
  color: var(--color-heading);
}

.name strong {
  font-weight: 700;
}

.meta {
  font-size: 0.875rem;
}

.issue {
  align-self: stretch;
  margin: 0.5rem 0 0;
  padding: 0.5rem 0.75rem;
  border-radius: var(--radius);
  background: var(--color-error-soft);
  color: var(--color-error);
  font-size: 0.875rem;
  text-align: left;
}

.pp-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  margin-top: auto;
  padding-top: 0.75rem;
}

.list-footer {
  margin: 1rem 0 0;
  font-size: 0.875rem;
}

/* Büyütülmüş görünüm */
.lightbox {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  padding: 1rem;
  background: rgb(0 0 0 / 0.85);
}

.lightbox img {
  max-width: 100%;
  max-height: calc(100vh - 8rem);
  max-height: calc(100dvh - 8rem);
  object-fit: contain;
  border-radius: var(--radius);
}

.lightbox-bar {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  color: #fff;
}

.lightbox-info {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}

.lightbox-name {
  font-size: 1.125rem;
  font-weight: 600;
}

.lightbox-issue {
  font-size: 0.875rem;
  color: #ffd4d4;
}

.lightbox-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
}

/* Sorun bildirme penceresi */
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 110;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: rgb(0 0 0 / 0.5);
}

.modal {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  width: min(100%, 520px);
  padding: 1.25rem;
}

.modal h2 {
  font-size: 1.125rem;
}

.modal p {
  margin: 0;
  font-size: 0.9375rem;
}

.reasons {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
}

.reason {
  padding: 0.25rem 0.625rem;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}

.reason:hover {
  border-color: var(--color-primary);
}

.reason.on {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.modal .form-actions {
  margin-top: 0;
}

@media (max-width: 720px) {
  .select {
    flex: 1 1 100%;
  }

  .link-button {
    margin-left: 0;
  }
}
</style>
