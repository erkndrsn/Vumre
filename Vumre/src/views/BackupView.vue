<script setup lang="ts">
import { ref } from 'vue'
import { download } from '@/api/client'

const busy = ref<'db' | 'full' | null>(null)
const error = ref('')
const lastDone = ref('')

async function backup(kind: 'db' | 'full') {
  busy.value = kind
  error.value = ''
  lastDone.value = ''
  try {
    const full = kind === 'full'
    await download(
      full ? '/backup?files=1' : '/backup',
      full ? 'vumre-yedek.zip' : 'vumre-yedek.db',
    )
    lastDone.value = new Date().toLocaleString('tr-TR')
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Yedek indirilemedi.'
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <section>
    <div class="page-header">
      <h1>Yedekleme</h1>
    </div>

    <p class="muted intro">
      Sunucudaki verilerin o anki kopyasını bilgisayarınıza indirir. Uygulama açıkken de güvenle
      alınabilir. İndirilen dosyalar umrecilerin kişisel bilgilerini ve pasaportlarını içerir;
      güvenli bir yerde saklayın.
    </p>

    <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div>
    <div v-if="lastDone" class="alert alert-success" role="status">
      Yedek indirildi ({{ lastDone }}).
    </div>

    <div class="card backup-card">
      <h2>Tam yedek (.zip)</h2>
      <p class="muted">
        Veritabanı + yüklenen dosyalar (pasaportlar, dokümanlar, tahsilat dekontları). Düzenli yedek
        için bunu kullanın.
      </p>
      <button class="btn btn-primary" :disabled="busy !== null" @click="backup('full')">
        {{ busy === 'full' ? 'Hazırlanıyor…' : 'Tam yedeği indir' }}
      </button>
    </div>

    <div class="card backup-card">
      <h2>Yalnızca veritabanı (.db)</h2>
      <p class="muted">Tüm kayıtlar; yüklenen dosyalar hariç. Daha küçük ve hızlıdır.</p>
      <button class="btn btn-secondary" :disabled="busy !== null" @click="backup('db')">
        {{ busy === 'db' ? 'Hazırlanıyor…' : 'Veritabanını indir' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.intro {
  max-width: 60rem;
}
.backup-card {
  max-width: 40rem;
  margin-bottom: 1rem;
}
.backup-card h2 {
  margin-top: 0;
}
</style>
