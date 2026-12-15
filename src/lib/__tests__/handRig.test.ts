import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { HandRig } from '../handRig'

function load(side: 'left' | 'right'): Promise<THREE.Object3D> {
  const buf = readFileSync(new URL(`../../../public/models/hands/${side}.glb`, import.meta.url))
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  return new Promise((res, rej) => new GLTFLoader().parse(ab, '', (g) => res(g.scene), rej))
}

type Pose = 'palm' | 'fist' | 'point' | 'pinch'
/** Synthetic 3D hand (palm facing the camera, fingers up), world units ~1 = palm length. */
export function synthHand(pose: Pose, mirror = 1): THREE.Vector3[] {
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x * mirror, y, z)
  const lm: THREE.Vector3[] = new Array(21)
  lm[0] = V(0, 0, 0)
  const flex: Record<Pose, number[][]> = {
    palm: [[0.05, 0.05, 0.03], [0.05, 0.05, 0.03], [0.05, 0.05, 0.03], [0.05, 0.05, 0.03]],
    fist: [[1.45, 1.6, 1.0], [1.5, 1.6, 1.0], [1.5, 1.6, 1.0], [1.5, 1.55, 1.0]],
    point: [[0, 0.05, 0.03], [1.5, 1.6, 1.0], [1.5, 1.6, 1.0], [1.5, 1.55, 1.0]],
    pinch: [[0.55, 0.75, 0.5], [0.3, 0.35, 0.25], [0.35, 0.4, 0.3], [0.4, 0.45, 0.3]],
  }
  const mcp = [[-0.3, 0.95], [-0.07, 1], [0.14, 0.95], [0.33, 0.84]]
  const L = [[0.45, 0.27, 0.22], [0.5, 0.3, 0.24], [0.46, 0.28, 0.22], [0.36, 0.21, 0.19]]
  for (let f = 0; f < 4; f++) {
    let x = mcp[f][0], y = mcp[f][1], z = 0, th = 0
    lm[5 + f * 4] = V(x, y, z)
    for (let k = 0; k < 3; k++) {
      th += flex[pose][f][k]
      y += Math.cos(th) * L[f][k]
      z += Math.sin(th) * L[f][k] // toward the camera / palm side
      lm[6 + f * 4 + k] = V(x, y, z)
    }
  }
  lm[1] = V(-0.2, 0.18, 0.05)
  lm[2] = V(-0.45, 0.4, 0.1)
  lm[3] = V(-0.6, 0.6, 0.15)
  lm[4] = pose === 'pinch' ? lm[8].clone().add(V(-0.02, -0.02, 0)) : V(-0.7, 0.8, 0.2)
  return lm
}

describe('HandRig', () => {
  for (const side of ['left', 'right'] as const)
    for (const pose of ['palm', 'fist', 'point', 'pinch'] as Pose[])
      it(`${side} ${pose}: every bone gets a finite pose`, async () => {
        const rig = new HandRig(await load(side), new THREE.MeshBasicMaterial())
        rig.update(synthHand(pose, side === 'left' ? -1 : 1).map((v) => v.multiplyScalar(1.5)))
        rig.root.traverse((o) => {
          const e = [...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray()]
          expect(e.every(Number.isFinite), `${o.name} ${e}`).toBe(true)
        })
      })

  it('rest pose reproduces the model bind orientation', async () => {
    const scene = await load('right')
    const rig = new HandRig(scene, new THREE.MeshBasicMaterial())
    const bones: THREE.Bone[] = []
    scene.traverse((o) => (o as THREE.Bone).isBone && bones.push(o as THREE.Bone))
    const restP = bones.map((b) => b.position.clone()), restQ = bones.map((b) => b.quaternion.clone())
    // feed the model's own joint positions back in (21-landmark subset) → orientations must match
    const idx = [0, 1, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14, 16, 17, 18, 19, 21, 22, 23, 24]
    const names = ['wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip']
    const byName = new Map(bones.map((b, i) => [b.name, i]))
    const order = [...names, ...['index', 'middle', 'ring', 'pinky'].flatMap((f) => ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'].map((s) => `${f}-finger-${s}`))]
    const lm = idx.map((k) => restP[byName.get(order[k])!].clone())
    rig.update(lm)
    for (const n of order) {
      const i = byName.get(n)!
      expect(bones[i].quaternion.angleTo(restQ[i]), n).toBeLessThan(0.2)
    }
  })
})
