// Float noise left in a parked camera must not read as movement
// (src/cameraNoiseSettle.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { installCameraNoiseSettle } from './cameraNoiseSettle.js';

const pose = () => ({
  position: { x: -2750742.29, y: 5118250.59, z: 2666161.73 },
  direction: { x: 0.4074854, y: -0.7582, z: 0.5090072 },
  up: { x: -0.2409644, y: 0.4483576, z: 0.8607622 },
  right: { x: -0.8808471, y: -0.4734007, z: 2e-13 },
});

/** A view whose original check records the pose it was asked to compare. */
function makeScene() {
  const seen = [];
  const view = Object.create({
    checkForCameraUpdates(scene) {
      seen.push({ scene, pose: structuredClone(this.camera) });
      return 'original-result';
    },
  });
  view.camera = pose();
  view._cameraClone = pose();
  return { scene: { _defaultView: view }, view, seen };
}

test('noise on a parked camera is restored to the recorded pose', () => {
  const { scene, view, seen } = makeScene();
  installCameraNoiseSettle(scene);
  view.camera.up.x += 1.8e-15;
  view.camera.right.y -= 1.9e-15;
  view.camera.direction.z += 2e-16;
  view.camera.position.x += 9e-10;
  assert.equal(view.checkForCameraUpdates(scene), 'original-result');
  assert.deepEqual(seen[0].pose, pose());
  assert.equal(seen[0].scene, scene);
});

// Each delta sits just above its limit, on every component.
for (const [vector, delta] of [
  ['position', 3e-6],
  ['direction', 3e-12],
  ['up', 3e-12],
  ['right', 3e-12],
]) {
  for (const axis of ['x', 'y', 'z']) {
    test(`a real ${vector}.${axis} change passes through untouched`, () => {
      const { scene, view, seen } = makeScene();
      installCameraNoiseSettle(scene);
      view.camera[vector][axis] += delta;
      view.camera.up.x += 1.8e-15;
      const moved = structuredClone(view.camera);
      view.checkForCameraUpdates(scene);
      assert.deepEqual(seen[0].pose, moved, 'no vector is rewritten');
    });
  }
}

test('uninstall restores the original check', () => {
  const { scene, view } = makeScene();
  const original = view.checkForCameraUpdates;
  const uninstall = installCameraNoiseSettle(scene);
  assert.notEqual(view.checkForCameraUpdates, original);
  uninstall();
  assert.equal(view.checkForCameraUpdates, original);
  assert.equal(Object.hasOwn(view, 'checkForCameraUpdates'), false);
});

test('a scene without the private view is left alone', () => {
  assert.doesNotThrow(() => installCameraNoiseSettle({})());
});

// The workaround wraps private Cesium members. Pin the shape it relies on, and
// fail when Cesium widens its tolerance so the module can go.
test('Cesium still compares the camera against its clone at EPSILON15', () => {
  const require = createRequire(import.meta.url);
  const enginePkg = require.resolve('@cesium/engine/package.json');
  const read = (rel) =>
    readFileSync(new URL(rel, pathToFileURL(enginePkg)), 'utf8');
  const scene = read('./Source/Scene/Scene.js');
  const view = read('./Source/Scene/View.js');
  assert.match(scene, /this\._defaultView = new View\(/);
  assert.match(scene, /this\._view\.checkForCameraUpdates\(this\)/);
  assert.match(view, /this\.camera = camera;/);
  assert.match(view, /this\._cameraClone = Camera\.clone\(camera\);/);
  // The two members the wrapper reads are the two the check compares. A rename
  // would make the wrapper throw inside the render loop.
  assert.match(
    view,
    /const camera = this\.camera;\s*const cameraClone = this\._cameraClone;/,
  );
  assert.match(view, /View\.prototype\.checkForCameraUpdates = function/);
  assert.match(
    view,
    /!cameraEqual\(camera, cameraClone, CesiumMath\.EPSILON15\)/,
    'Cesium changed its camera tolerance: re-check src/cameraNoiseSettle.js',
  );
});
