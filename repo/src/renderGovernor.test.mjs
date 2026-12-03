import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  installRenderGovernor,
  holdContinuousRender,
  releaseContinuousRender,
  uninstallRenderGovernor,
  governorRequestRender,
  getRenderGovernorDiagnostics,
  _resetRenderGovernorForTest,
} from './renderGovernor.js';

function makeViewer() {
  const calls = { requestRender: 0 };
  const scene = {
    requestRenderMode: false,
    maximumRenderTimeChange: 0,
    requestRender() { calls.requestRender += 1; },
  };
  const camera = { moveStart: makeEvent(), moveEnd: makeEvent() };
  return { viewer: { scene, camera, targetFrameRate: 60 }, scene, camera, calls };
}

function makeEvent() {
  const listeners = new Set();
  return {
    addEventListener(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    raise() { for (const listener of listeners) listener(); },
    count: () => listeners.size,
  };
}

beforeEach(() => _resetRenderGovernorForTest());

test('install with zero holds enters idle mode and pins maximumRenderTimeChange', () => {
  const { viewer, scene } = makeViewer();
  installRenderGovernor(viewer);
  assert.equal(scene.requestRenderMode, true);
  assert.equal(scene.maximumRenderTimeChange, Infinity);
  assert.equal(getRenderGovernorDiagnostics().mode, 'idle');
});

test('a hold flips to continuous; releasing the last hold returns to idle with a settling frame', () => {
  const { viewer, scene, calls } = makeViewer();
  installRenderGovernor(viewer);
  const settleBaseline = calls.requestRender;
  holdContinuousRender('flights');
  assert.equal(scene.requestRenderMode, false);
  assert.equal(getRenderGovernorDiagnostics().mode, 'continuous');
  releaseContinuousRender('flights');
  assert.equal(scene.requestRenderMode, true);
  // Entering idle renders one settling frame.
  assert.equal(calls.requestRender, settleBaseline + 1);
});

test('holds are identity-keyed: double-hold cannot leak, double-release cannot corrupt', () => {
  const { viewer, scene } = makeViewer();
  installRenderGovernor(viewer);
  holdContinuousRender('traffic');
  holdContinuousRender('traffic');
  releaseContinuousRender('traffic');
  assert.equal(scene.requestRenderMode, true, 'single release clears an idempotent double-hold');
  releaseContinuousRender('traffic');
  releaseContinuousRender('never-held');
  assert.equal(scene.requestRenderMode, true);
});

test('mode stays continuous until the LAST holder releases', () => {
  const { viewer, scene } = makeViewer();
  installRenderGovernor(viewer);
  holdContinuousRender('flights');
  holdContinuousRender('satellites');
  releaseContinuousRender('flights');
  assert.equal(scene.requestRenderMode, false);
  assert.deepEqual(getRenderGovernorDiagnostics().holds, ['satellites']);
  releaseContinuousRender('satellites');
  assert.equal(scene.requestRenderMode, true);
});

test('governorRequestRender forwards to the scene and records reasons only in idle mode', () => {
  const { viewer, calls } = makeViewer();
  installRenderGovernor(viewer);
  const baseline = calls.requestRender;
  governorRequestRender('layer-tick:earthquakes');
  assert.equal(calls.requestRender, baseline + 1);
  assert.equal(getRenderGovernorDiagnostics().recentRequests.at(-1).reason, 'layer-tick:earthquakes');
  holdContinuousRender('flights');
  const idleRequests = getRenderGovernorDiagnostics().recentRequests.length;
  governorRequestRender('slider');
  assert.equal(
    getRenderGovernorDiagnostics().recentRequests.length,
    idleRequests,
    'continuous-mode requests are not recorded as idle diagnostics',
  );
});

test('hold/release/request are safe no-ops before install (test environments without a viewer)', () => {
  holdContinuousRender('flights');
  releaseContinuousRender('flights');
  governorRequestRender('noop');
  assert.equal(getRenderGovernorDiagnostics().installed, false);
});

test('holds registered before install apply at install time', () => {
  holdContinuousRender('flights');
  const { viewer, scene } = makeViewer();
  installRenderGovernor(viewer);
  assert.equal(scene.requestRenderMode, false, 'pre-install hold keeps continuous mode');
  releaseContinuousRender('flights');
  assert.equal(scene.requestRenderMode, true);
});

test('a parked scene that only the aircraft fleets animate is capped at 30 fps', () => {
  const { viewer } = makeViewer();
  installRenderGovernor(viewer);
  holdContinuousRender('flights');
  assert.equal(viewer.targetFrameRate, 30);
  holdContinuousRender('military');
  assert.equal(viewer.targetFrameRate, 30);
  releaseContinuousRender('flights');
  assert.equal(viewer.targetFrameRate, 30, 'military alone is a fleet too');
});

test('any other holder keeps the full frame rate', () => {
  const { viewer } = makeViewer();
  installRenderGovernor(viewer);
  holdContinuousRender('satellites');
  assert.equal(viewer.targetFrameRate, 60);
  holdContinuousRender('flights');
  assert.equal(viewer.targetFrameRate, 60);
  releaseContinuousRender('satellites');
  assert.equal(viewer.targetFrameRate, 30);
  holdContinuousRender('tracked-entity');
  assert.equal(viewer.targetFrameRate, 60);
});

test('a moving camera gets the full frame rate until it settles', () => {
  const { viewer, camera } = makeViewer();
  installRenderGovernor(viewer);
  holdContinuousRender('flights');
  camera.moveStart.raise();
  assert.equal(viewer.targetFrameRate, 60);
  holdContinuousRender('military');
  assert.equal(viewer.targetFrameRate, 60, 'a hold change keeps the movement');
  camera.moveEnd.raise();
  assert.equal(viewer.targetFrameRate, 30);
});

test('idle mode and uninstall leave the full frame rate behind', () => {
  const { viewer, camera } = makeViewer();
  installRenderGovernor(viewer);
  assert.equal(viewer.targetFrameRate, 60);
  holdContinuousRender('flights');
  releaseContinuousRender('flights');
  assert.equal(viewer.targetFrameRate, 60);
  holdContinuousRender('flights');
  uninstallRenderGovernor(viewer);
  assert.equal(viewer.targetFrameRate, 60);
  assert.equal(camera.moveStart.count() + camera.moveEnd.count(), 0);
});

test('installing twice subscribes to the camera once', () => {
  const { viewer, camera } = makeViewer();
  installRenderGovernor(viewer);
  installRenderGovernor(viewer);
  assert.equal(camera.moveStart.count(), 1);
  assert.equal(camera.moveEnd.count(), 1);
});
