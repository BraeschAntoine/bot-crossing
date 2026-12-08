import * as THREE from 'three'

/**
 * Volcanoes for the worlds that ask for them (`planet.volcanoes`): big cones in the far
 * field, each with a caldera full of lava, glowing streams down its flanks and a plume of
 * smoke rising off the top.
 *
 * The cone is part of the height field, so the terrain, the scatter, the water and anything
 * that asks for the ground's height all agree about it. The lava is the terrain's own vertex
 * glow (see `volcanoGlow`, read where the terrain is coloured). Only the smoke is a mesh of its
 * own — a short loop of puffs, moved in `onBeforeRender` so it needs no hook in the frame loop.
 *
 *   volcanoes { count, height: [min, max], radius: [min, max], smoke }
 */

/** Never closer than this to the middle: the cones belong on the skyline, not over the plots. */
const NEAR = 90
const FAR = 122

export function makeVolcanoes(planet, seed, mulberry) {
  const spec = planet.volcanoes
  if (!spec) return []
  const rand = mulberry(seed ^ 0x7a1c)
  const out = []
  for (let i = 0; i < spec.count; i++) {
    // Mostly across the far side of the default view (toward -Z), where they stand behind
    // the colony on the horizon; any past the third go round the back.
    const a = i < 3 ? -Math.PI / 2 + (i - 1) * 0.85 + (rand() - 0.5) * 0.35 : rand() * Math.PI * 2
    const d = NEAR + rand() * (FAR - NEAR)
    const r = spec.radius[0] + rand() * (spec.radius[1] - spec.radius[0])
    const h = spec.height[0] + rand() * (spec.height[1] - spec.height[0])
    out.push({
      x: Math.cos(a) * d,
      z: Math.sin(a) * d,
      r,
      h,
      crater: r * 0.17,
      depth: h * 0.16,
      phase: rand() * Math.PI * 2,
      streams: 4 + Math.floor(rand() * 3),
    })
  }
  return out
}

/** Height the cone adds at (x, z): a concave flank up to a rim, then the caldera's bowl. */
export function volcanoHeight(v, x, z, wobble) {
  const d = Math.hypot(x - v.x, z - v.z)
  if (d >= v.r) return 0
  const t = d / v.r
  const rimT = v.crater / v.r
  const flank = (s) => v.h * Math.pow(1 - s, 1.5)
  if (t >= rimT) {
    // Gullies down the flank, fading out toward the foot so the base meets the ground.
    return flank(t) + wobble * v.h * 0.06 * (1 - t)
  }
  const rim = flank(rimT)
  const u = t / rimT
  return rim - v.depth * (1 - u * u)
}

/**
 * How much a ground vertex glows: all of the caldera floor, and a few streams running down
 * from the rim, bent by noise so they wander like flows rather than radiate like spokes.
 */
export function volcanoGlow(v, x, z, wobble) {
  const dx = x - v.x
  const dz = z - v.z
  const d = Math.hypot(dx, dz)
  if (d >= v.r) return 0
  const t = d / v.r
  const rimT = v.crater / v.r
  if (t < rimT * 0.85) return 1
  if (t < rimT * 1.05) return 0
  const ang = Math.atan2(dz, dx)
  const flow = Math.sin(ang * v.streams + v.phase + wobble * 2.4 + t * 3)
  const stream = THREE.MathUtils.smoothstep(flow, 0.9, 0.985)
  const reach = 1 - THREE.MathUtils.smoothstep(t, 0.35, 0.8)
  return stream * reach
}

/**
 * The smoke over every caldera. `heightAt` gives the ground under each crater, so the plume
 * starts in it rather than floating above or buried below.
 */
export function createVolcanoSmoke(volcanoes, heightAt, color = 0x4a4240) {
  const group = new THREE.Group()
  group.name = 'volcano-smoke'
  const puffGeo = new THREE.IcosahedronGeometry(1, 1)
  const PUFFS = 9
  const plumes = []
  for (const v of volcanoes) {
    const base = heightAt(v.x + v.crater * 0.4, v.z)
    const puffs = []
    for (let i = 0; i < PUFFS; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 1,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        flatShading: true,
      })
      const m = new THREE.Mesh(puffGeo, mat)
      m.renderOrder = 2
      m.frustumCulled = false
      group.add(m)
      puffs.push(m)
    }
    plumes.push({ v, base, puffs })
  }

  // Each puff rides a loop: born small in the crater, rising, swelling and drifting with the
  // wind, fading as it goes. Offsetting their phases keeps the column continuous.
  // Driven from the first puff's own render callback (an invisible mesh is never rendered, so
  // it would never be called). Positions written here land on the next frame: unnoticeable.
  const animate = () => {
    const time = performance.now() / 1000
    for (const { v, base, puffs } of plumes) {
      for (let i = 0; i < puffs.length; i++) {
        const p = (time * 0.035 + i / puffs.length + v.phase) % 1
        const m = puffs[i]
        const s = v.crater * (0.45 + p * 1.6)
        m.scale.setScalar(s)
        m.position.set(v.x + p * p * v.h * 0.9, base + p * v.h * 1.3, v.z - p * v.h * 0.25)
        m.rotation.set(p * 2 + i, p * 3, 0)
        m.material.opacity = 0.5 * Math.sin(Math.PI * Math.min(1, p * 1.2))
      }
    }
  }
  if (plumes.length) plumes[0].puffs[0].onBeforeRender = animate
  group.userData.dispose = () => {
    puffGeo.dispose()
    group.traverse((o) => o.material?.dispose())
  }
  return group
}
