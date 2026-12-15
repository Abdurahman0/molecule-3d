import * as THREE from 'three'
import { AtomSprings, MolBody } from './physics'

/** Target transform of the model, driven by the virtual hands (mouse/touch use OrbitControls on the camera). */
export const view = { quat: new THREE.Quaternion(), pan: new THREE.Vector3(), zoom: 1 }


/** Collider in model-local (spin group) space: an atom, or the whole Bohr atom. `i` = atom index or -1. */
export interface Collider {
  pos: THREE.Vector3
  r: number
  i: number
  el?: string
  /** short info for the atom tooltip */
  info?: string
}

/**
 * Live state of the model shared between the scene and the hand interaction:
 * world bounds, interaction highlight (0 none, 1 hand touching, 2 grabbed), colliders, physics.
 */
export const modelInfo = {
  center: new THREE.Vector3(),
  radius: 1,
  highlight: 0,
  /** object whose matrixWorld maps collider positions to world space (the spinning inner group) */
  root: null as THREE.Object3D | null,
  /** world scale of the model (fit × zoom) */
  scale: 1,
  colliders: [] as Collider[],
  springs: null as AtomSprings | null,
  body: new MolBody(),
  /** grab "squash" amount (decays back to 0) */
  squash: 0,
  /** hands are in the scene (pauses auto-rotation so the model only moves when you move it) */
  handsActive: false,
}

export function resetView() {
  view.quat.identity()
  view.pan.set(0, 0, 0)
  view.zoom = 1
  modelInfo.body.stop()
}

export const clampZoom = (z: number) => Math.max(0.3, Math.min(3.5, z))
