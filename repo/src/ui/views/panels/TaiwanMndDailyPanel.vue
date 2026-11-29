<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';

// 台灣專屬面板,跟 TaiwanVesselsPanel.vue 同一慣例:固定繁體中文,不走 i18n。
const isExpanded = ref(false);
const data = ref(null);
const sourceError = ref(false);
let refreshTimer = null;
let fetchAbort = null;

async function refresh() {
  fetchAbort?.abort();
  fetchAbort = new AbortController();
  try {
    const res = await fetch('/api/taiwan-mnd-daily', { signal: fetchAbort.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    data.value = body.data || null;
    sourceError.value = Boolean(body.sourceError);
  } catch (err) {
    if (err.name !== 'AbortError') sourceError.value = true;
  }
}

onMounted(() => {
  refresh();
  // 來源本身一天只更新一次(server 端也有 24 小時快取),不需要常態打 API。
  refreshTimer = setInterval(refresh, 30 * 60 * 1000);
});

onUnmounted(() => {
  if (refreshTimer) clearInterval(refreshTimer);
  fetchAbort?.abort();
});

function toggleExpand() {
  isExpanded.value = !isExpanded.value;
}

function formatTaiwanTime(epochMs) {
  if (!Number.isFinite(epochMs)) return '--';
  const d = new Date(epochMs);
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}

const windowLabel = computed(() => {
  if (!data.value) return '--';
  return `${formatTaiwanTime(data.value.windowStart)} 至 ${formatTaiwanTime(data.value.windowEnd)}`;
});

const sortiesLabel = computed(() => {
  const n = data.value?.aircraftSorties;
  return Number.isFinite(n) ? String(n) : '--';
});

const officialShipsLabel = computed(() => {
  const n = data.value?.officialShips;
  return Number.isFinite(n) ? String(n) : '未公告';
});

const medianLineLabel = computed(() => {
  const n = data.value?.medianLineCrossings;
  if (!Number.isFinite(n) || n <= 0) return '否';
  return `是（${n} 架次）`;
});
</script>

<template>
  <div class="mnd-daily-dock" :class="{ 'dock-collapsed': !isExpanded }">
    <button
      class="mnd-toggle-tab"
      type="button"
      @click="toggleExpand"
      :title="isExpanded ? '收合每日軍事態勢面板' : '展開每日軍事態勢面板'"
    >
      <span class="tab-icon">⚑</span>
      <span class="tab-count">{{ data ? sortiesLabel : '…' }}</span>
    </button>

    <div v-show="isExpanded" class="mnd-panel-content">
      <div class="mnd-panel-header">
        <span class="icon-flag">⚑</span>
        <span>每日軍事態勢（國防部公告）</span>
      </div>

      <div v-if="!data" class="mnd-panel-body mnd-empty">
        {{ sourceError ? '暫無資料（來源暫時連不到）' : '載入中…' }}
      </div>

      <div v-else class="mnd-panel-body">
        <div class="mnd-row"><span class="k">統計區間:</span> <span class="v">{{ windowLabel }}</span></div>
        <div class="mnd-row"><span class="k">架次:</span> <span class="v">{{ sortiesLabel }}</span></div>
        <div class="mnd-row"><span class="k">PLAN 船:</span> <span class="v">{{ data.planShips ?? '--' }}</span></div>
        <div class="mnd-row"><span class="k">官方船:</span> <span class="v">{{ officialShipsLabel }}</span></div>
        <div class="mnd-row"><span class="k">進入 ADIZ 架次:</span> <span class="v">{{ data.adizEntries ?? '--' }}</span></div>
        <div class="mnd-row"><span class="k">越過中線:</span> <span class="v">{{ medianLineLabel }}</span></div>
        <div class="mnd-source">資料來源:國防部官方公告,統計基準前一日 6am 至當日 6am(UTC+8),非即時位置</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mnd-daily-dock {
  position: fixed;
  top: 72px;
  left: 18px;
  z-index: 1200;
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  pointer-events: auto;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang TC", "Microsoft JhengHei", sans-serif;
  transition: transform 0.25s ease-out;
}

.mnd-daily-dock.dock-collapsed {
  transform: translateX(calc(-100% + 42px));
}

.mnd-toggle-tab {
  width: 40px;
  height: 48px;
  background: rgba(18, 28, 38, 0.9);
  border: 1px solid rgba(255, 180, 57, 0.4);
  border-left: none;
  border-radius: 0 8px 8px 0;
  color: #ffb439;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 4px 4px 16px rgba(0, 0, 0, 0.4);
  transition: all 0.2s ease;
}

.mnd-toggle-tab:hover {
  background: rgba(28, 44, 60, 0.95);
  border-color: #ffb439;
}

.tab-icon {
  font-size: 14px;
  line-height: 1;
}

.tab-count {
  font-size: 12px;
  margin-top: 4px;
  font-weight: 600;
}

.mnd-panel-content {
  width: 260px;
  background: rgba(15, 23, 33, 0.92);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 180, 57, 0.35);
  border-radius: 8px 0 8px 8px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.55);
  color: #e6f7ff;
  font-size: 12px;
  overflow: hidden;
}

.mnd-panel-header {
  padding: 10px 14px;
  background: rgba(24, 38, 54, 0.9);
  border-bottom: 1px solid rgba(255, 180, 57, 0.25);
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.mnd-panel-body {
  padding: 10px 14px;
}

.mnd-empty {
  color: rgba(230, 247, 255, 0.6);
}

.mnd-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 0;
}

.mnd-row .k {
  color: rgba(230, 247, 255, 0.7);
}

.mnd-row .v {
  font-weight: 600;
}

.mnd-source {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 180, 57, 0.2);
  font-size: 10px;
  color: rgba(230, 247, 255, 0.55);
  line-height: 1.4;
}
</style>
