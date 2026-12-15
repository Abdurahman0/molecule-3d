import { useEffect, useMemo, useRef } from 'react'
import { useGLTF } from '@react-three/drei'
import * as THREE from 'three'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { HandRig } from '../lib/handRig'

const BASE = import.meta.env.BASE_URL
const LEFT = `${BASE}models/hands/left.glb`
const RIGHT = `${BASE}models/hands/right.glb`

export interface RealisticHandsApi {
  /** pose slot `i` from world-space landmarks; glow 0..1 with colour (touch / grab feedback) */
  update(i: number, joints: THREE.Vector3[] | null, side: 'left' | 'right', glow: number, glowColor: THREE.Color): void
}

const BASE_RIM = new THREE.Color('#8fb8ff')

/** Skin: physical material with sheen + a fresnel rim term so the hand reads on the dark background. */
function skinMaterial() {
  const rim = { rimColor: { value: BASE_RIM.clone() }, rimStrength: { value: 0.35 } }
  const m = new THREE.MeshPhysicalMaterial({
    transparent: true, opacity: 1, // sorts into the transparent pass, after the depth clear (always on top)
    color: '#d8a184', roughness: 0.58, metalness: 0,
    sheen: 0.7, sheenRoughness: 0.45, sheenColor: new THREE.Color('#ff9a80'),
    clearcoat: 0.06, clearcoatRoughness: 0.6,
    emissive: new THREE.Color('#4a170a'), emissiveIntensity: 0.22, // faint warm "subsurface" tint
  })
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, rim)
    sh.fragmentShader = 'uniform vec3 rimColor;\nuniform float rimStrength;\n' + sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      { float rimF = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.6);
        totalEmissiveRadiance += rimColor * rimF * rimStrength; }`,
    )
  }
  m.userData.rim = rim
  return m
}

export function RealisticHands({ count, apiRef, onReady, renderOrder = 0 }: { count: number; apiRef: { current: RealisticHandsApi | null }; onReady: (ok: boolean) => void; renderOrder?: number }) {
  const readyCb = useRef(onReady)
  useEffect(() => {
    readyCb.current = onReady
  }, [onReady])
  const left = useGLTF(LEFT)
  const right = useGLTF(RIGHT)
  const slots = useMemo(
    () =>
      Array.from({ length: count }, () => {
        const mat = skinMaterial()
        const rigs = { mat, left: new HandRig(cloneSkinned(left.scene), mat), right: new HandRig(cloneSkinned(right.scene), mat) }
        // drawn after the scene's depth clear → always on top of the molecule (see VirtualHands)
        for (const r of [rigs.left, rigs.right]) r.root.traverse((o) => (o.renderOrder = renderOrder))
        return rigs
      }),
    [count, left, right, renderOrder],
  )

  useEffect(() => {
    // test hook (inspect rig state from automated browser tests)
    const w = window as unknown as { __m3d?: Record<string, unknown> }
    if (w.__m3d) w.__m3d.rigs = slots
    apiRef.current = {
      update(i, joints, side, glow, glowColor) {
        const s = slots[i]
        if (!s) return
        s.left.root.visible = !!joints && side === 'left'
        s.right.root.visible = !!joints && side === 'right'
        if (!joints) return
        ;(side === 'left' ? s.left : s.right).update(joints)
        const rim = s.mat.userData.rim
        rim.rimColor.value.copy(BASE_RIM).lerp(glowColor, glow)
        rim.rimStrength.value = 0.35 + glow * 1.6
        s.mat.emissiveIntensity = 0.22 + glow * 0.25
      },
    }
    readyCb.current(true)
    return () => {
      readyCb.current(false)
      apiRef.current = null
      slots.forEach((s) => {
        s.mat.dispose()
        for (const r of [s.left, s.right])
          r.root.traverse((o) => (o as THREE.SkinnedMesh).isSkinnedMesh && (o as THREE.SkinnedMesh).skeleton.dispose())
      })
    }
  }, [slots, apiRef])

  return (
    <group>
      {slots.map((s, i) => (
        <group key={i}>
          <primitive object={s.left.root} visible={false} />
          <primitive object={s.right.root} visible={false} />
        </group>
      ))}
    </group>
  )
}

