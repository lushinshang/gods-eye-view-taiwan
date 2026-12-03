/**
 * Keep float noise in a parked camera from reading as movement.
 *
 * Cesium decides whether the camera moved by comparing it with the pose it
 * recorded last, at a 1e-15 tolerance. Reading `camera.heading`, `pitch` or
 * `roll` converts the camera into a local frame and back, and in some poses the
 * result keeps landing just past that tolerance (about 2e-15 was measured).
 * The scene then renders continuously with nothing animating, and `moveEnd`
 * never fires, which also keeps the render governor's frame rate cap lifted.
 * Cesium reads those getters itself, so the app cannot avoid the noise.
 *
 * Before each check, a pose that differs from the recorded one only by noise is
 * put back to it. It wraps a private Cesium member:
 * `src/cameraNoiseSettle.test.mjs` fails if the shape it relies on changes.
 */

/** Metres. Far below anything a user or an animation moves the camera. */
const POSITION_NOISE = 1e-6;
/** Unit-vector components. Several hundred times the measured noise. */
const AXIS_NOISE = 1e-12;
const VECTORS = [
  ['position', POSITION_NOISE],
  ['direction', AXIS_NOISE],
  ['up', AXIS_NOISE],
  ['right', AXIS_NOISE],
];

const within = (a, b, limit) =>
  Math.abs(a.x - b.x) <= limit &&
  Math.abs(a.y - b.y) <= limit &&
  Math.abs(a.z - b.z) <= limit;

function settle(camera, recorded) {
  if (
    !VECTORS.every(([key, limit]) => within(camera[key], recorded[key], limit))
  )
    return;
  for (const [key] of VECTORS) {
    camera[key].x = recorded[key].x;
    camera[key].y = recorded[key].y;
    camera[key].z = recorded[key].z;
  }
}

/**
 * @param {object} scene Cesium Scene.
 * @returns {() => void} uninstall
 */
export function installCameraNoiseSettle(scene) {
  const view = scene?._defaultView;
  if (!view?.checkForCameraUpdates) return () => {};
  const check = view.checkForCameraUpdates;
  const hadOwn = Object.hasOwn(view, 'checkForCameraUpdates');
  view.checkForCameraUpdates = function (currentScene) {
    settle(this.camera, this._cameraClone);
    return check.call(this, currentScene);
  };
  return () => {
    if (hadOwn) view.checkForCameraUpdates = check;
    else delete view.checkForCameraUpdates;
  };
}
