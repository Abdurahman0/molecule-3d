import * as THREE from 'three'

/** Target transform of the model, driven by the virtual hands (mouse/touch use OrbitControls on the camera). */
export const view = { quat: new THREE.Quaternion(), pan: new THREE.Vector3(), zoom: 1 }

/** Live world-space bounds of the model + interaction highlight (0 none, 1 hand touching, 2 grabbed). */
export const modelInfo = { center: new THREE.Vector3(), radius: 1, highlight: 0 }

export function resetView() {
  view.quat.identity()
  view.pan.set(0, 0, 0)
  view.zoom = 1
}

export const clampZoom = (z: number) => Math.max(0.3, Math.min(3.5, z))
