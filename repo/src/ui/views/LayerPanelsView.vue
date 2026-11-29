<script setup>
import { t } from '../../i18n/index.js';
import RailPanel from '../rail/RailPanel.vue';
import CctvPanel from './panels/CctvPanel.vue';
import StreetLevelPanel from './panels/StreetLevelPanel.vue';
import DrawControls from './panels/DrawControls.vue';
import GeoImport from './panels/GeoImport.vue';
</script>

<template>
  <div id="left-panel-stack" class="ui-scroll">
  <!-- Data Layer Toggle Panel -->
  <RailPanel id="data-panel" start-collapsed class="active" :title="t('DATA LAYERS')">
    <div id="data-toggles" class="data-toggle-list ui-scroll"></div>
  </RailPanel>

  <!-- Utilities: Directions (LayerPanel renders its row here), Draw, Import -->
  <RailPanel id="utilities-panel" start-collapsed :title="t('UTILITIES')" :hint="t('Directions, drawing and your own files')" scroll>
    <div id="utilities-toggles" class="data-toggle-list utilities-list"></div>
    <div class="utilities-tools"><DrawControls /><GeoImport /></div>
  </RailPanel>

  <!-- CCTV Coverage Panel -->
  <CctvPanel />

  <!-- Street Level Panel (moved into #right-context-rail at runtime) -->
  <StreetLevelPanel />

  </div>
</template>
