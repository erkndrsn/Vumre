<script setup lang="ts">
// Acentenin kimlik sayfası: yüklenen kimlikler büyük kartlarda, altında ad soyad.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { listAgencyPilgrims } from '@/api/agency'
import type { AgencyPilgrim, IdCard } from '@/types/payload'

type WithCard = AgencyPilgrim & { idCard: IdCard }

const NO_FLIGHT = 'none'

const items = ref<AgencyPilgrim[]>([])
const loading = ref(false)
const error = ref('')
const search = ref('')
const flightPointFilter = ref('')
const viewing = ref<WithCard | null>(null)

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
const missingCount = computed(() => items.value.length - withCard.value.length)

/** Uçuş noktası seçenekleri, kimliği yüklü kişi sayılarıyla; seçilmemişler en sonda. */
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

const filtered = computed(() => {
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

const hasFilters = computed(() => !!search.value || !!flightPointFilter.value)

function clearFilters() {
  search.value = ''
  flightPointFilter.value = ''
}

function show(p: WithCard) {
  if (isImage(p.idCard)) viewing.value = p
  else window.open(p.idCard.url, '_blank', 'noopener')
}

/** Büyütülmüş görünümde ok tuşlarıyla filtrelenmiş listedeki önceki/sonraki kimliğe geçilir. */
function step(delta: number) {
  const list = filtered.value.filter((p) => isImage(p.idCard))
  if (!viewing.value || !list.length) return
  const i = list.findIndex((p) => p.id === viewing.value!.id)
  viewing.value = list[(i + delta + list.length) % list.length] ?? null
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') viewing.value = null
  else if (e.key === 'ArrowRight') step(1)
  else if (e.key === 'ArrowLeft') step(-1)
}

watch(viewing, (on, was) => {
  if (on && !was) window.addEventListener('keydown', onKey)
  else if (!on) window.removeEventListener('keydown', onKey)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

async function load() {
  loading.value = true
  error.value = ''
  try {
    items.value = await listAgencyPilgrims()
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Kimlikler yüklenemedi.'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="agency-ids">
    <div class="page-header">
      <div>
        <h1>Kimlikler</h1>
        <p v-if="items.length" class="muted subtitle">
          {{ num.format(withCard.length) }} kimlik yüklü
          <template v-if="missingCount">
            · {{ num.format(missingCount) }} umrecinin kimliği eksik
          </template>
        </p>
      </div>
      <button class="btn btn-secondary" :disabled="loading" @click="load">
        {{ loading ? 'Yükleniyor…' : 'Yenile' }}
      </button>
    </div>

    <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div>

    <div class="card filters">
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

      <select v-model="flightPointFilter" class="select" aria-label="Uçuş noktasına göre filtrele">
        <option value="">Tüm uçuş noktaları</option>
        <option v-for="f in flightPoints" :key="f.key" :value="f.key">
          {{ f.name }} ({{ num.format(f.count) }})
        </option>
      </select>

      <button v-if="hasFilters" type="button" class="link-button" @click="clearFilters">
        Filtreleri temizle
      </button>
    </div>

    <p v-if="loading && !items.length" class="card empty-state">Yükleniyor…</p>
    <div v-else-if="!filtered.length" class="card empty-state">
      <p>
        {{ withCard.length ? 'Filtrelere uyan kimlik yok.' : 'Henüz yüklenmiş kimlik yok.' }}
      </p>
      <button
        v-if="hasFilters"
        type="button"
        class="btn btn-secondary btn-sm"
        @click="clearFilters"
      >
        Filtreleri temizle
      </button>
    </div>
    <template v-else>
      <ul class="grid">
        <li v-for="p in filtered" :key="p.id" class="id-card">
          <button
            type="button"
            class="id-image"
            :class="{ pdf: !isImage(p.idCard) }"
            :aria-label="`${fullName(p)} kimlik resmini aç`"
            @click="show(p)"
          >
            <img v-if="isImage(p.idCard)" :src="p.idCard.url" alt="" loading="lazy" />
            <span v-else class="file-icon">
              <strong>PDF</strong>
              <span>Yeni sekmede açmak için tıklayın</span>
            </span>
          </button>
          <div class="id-name">
            <span class="name"
              >{{ p.firstName }} <strong>{{ p.lastName }}</strong></span
            >
            <span class="meta muted">
              {{ p.flightPoint?.name ?? 'Uçuş noktası seçilmemiş' }}
              <template v-if="p.roomNumber"> · Oda {{ p.roomNumber }}</template>
            </span>
          </div>
        </li>
      </ul>
      <p class="list-footer muted">
        <template v-if="filtered.length !== withCard.length">
          {{ num.format(filtered.length) }} / {{ num.format(withCard.length) }} kimlik gösteriliyor
        </template>
        <template v-else>{{ num.format(withCard.length) }} kimlik</template>
      </p>
    </template>

    <Teleport to="body">
      <div
        v-if="viewing"
        class="lightbox"
        role="dialog"
        aria-modal="true"
        :aria-label="`${fullName(viewing)} kimlik resmi`"
        @click="viewing = null"
      >
        <img :src="viewing.idCard.url" :alt="`${fullName(viewing)} kimlik resmi`" @click.stop />
        <div class="lightbox-bar" @click.stop>
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            aria-label="Önceki"
            @click="step(-1)"
          >
            ‹
          </button>
          <span class="lightbox-name">{{ fullName(viewing) }}</span>
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            aria-label="Sonraki"
            @click="step(1)"
          >
            ›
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
    </Teleport>
  </section>
</template>

<style scoped>
.agency-ids {
  max-width: 1400px;
}

.subtitle {
  margin-top: 0.25rem;
  font-size: 0.9375rem;
}

.alert {
  margin-bottom: 1rem;
}

/* Filtre çubuğu */
.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  padding: 0.875rem 1rem;
  margin-bottom: 1rem;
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

/* Kimlik kartları */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr));
  gap: 1.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.id-card {
  display: flex;
  flex-direction: column;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  overflow: hidden;
}

.id-image {
  display: flex;
  align-items: center;
  justify-content: center;
  /* Kimlik kartı oranı (ID-1, 85,6 × 54 mm); görsel kesilmeden sığdırılır. */
  aspect-ratio: 85.6 / 54;
  padding: 0.5rem;
  border: 0;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-background);
  cursor: zoom-in;
}

.id-image.pdf {
  cursor: pointer;
}

.id-image:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.id-image img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: calc(var(--radius) - 2px);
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

.id-name {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  padding: 0.875rem 1rem;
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
  max-height: calc(100vh - 6rem);
  max-height: calc(100dvh - 6rem);
  object-fit: contain;
  border-radius: var(--radius);
}

.lightbox-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  color: #fff;
}

.lightbox-name {
  min-width: 10rem;
  font-size: 1.125rem;
  font-weight: 600;
  text-align: center;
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
