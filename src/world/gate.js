import * as THREE from 'three'
import { withCurve } from '../core/curve.js'
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js'
import { mulberry } from './planet.js'

/**
 * The dwarf crew's way in and out: a gate carved into a crag, with a stone stair down from
 * it. It stands where the lander stands and keeps the lander's whole contract — `group`,
 * `shipDoor()`, `shipAirlock()`, `update()`, `ping()`, `dispose()` — with the door and the
 * airlock at the same local points, so a crew walks out of the mountain exactly the way it
 * walks down the ramp, and nothing that talks to the ship needs to know which one it got.
 */

const STONE = 0x6e6a66
const STONE_DARK = 0x4e4b48
const STONE_LIGHT = 0x8f8a84
const WOOD = 0x6b4128
const IRON = 0x3a3a3e
const GOLD = 0xc9a24f

// Same points as the lander's ramp: the hatch at its top, the ground at its foot.
const TOP_Y = 3.05
const TOP_Z = 2.68
const FOOT_Z = 6.1

export class Gate {
  constructor(scene, position) {
    this.group = new THREE.Group()
    this.group.position.copy(position)
    this.group.rotation.y = Math.atan2(-position.x, -position.z)
    this.group.name = 'ship'
    scene.add(this.group)
    this.scene = scene
    this.footRadius = 3.6

    this._buildCrag()
    this._buildStair()
    this._buildFires()

    this.doorLocal = new THREE.Vector3(0, 0, FOOT_Z + 0.6)
    this.airlockLocal = new THREE.Vector3(0, TOP_Y + 0.02, TOP_Z - 0.3)
    this.traffic = 0
  }

  _buildCrag() {
    const rand = mulberry(0x6a7e)
    const parts = []
    // The crag: a few faceted masses, the biggest behind the gate, stepping down either side.
    const masses = [
      [0, 2.4, -2.2, 3.4, 1.15, 0.95],
      [-2.5, 1.4, -0.8, 2.2, 1.0, 0.9],
      [2.6, 1.6, -0.9, 2.3, 1.05, 0.9],
      [0.6, 4.6, -2.6, 1.9, 1.1, 0.95],
      [-1.9, 0.5, 1.6, 1.0, 0.8, 0.9],
      [2.0, 0.5, 1.7, 1.0, 0.75, 0.9],
    ]
    for (const [x, y, z, r, sy, sz] of masses) {
      parts.push([rock(r, rand, 1, sy, sz).translate(x, y, z), rand() > 0.5 ? STONE : STONE_DARK])
    }
    // A landing the gate opens onto, level with the top of the stair, built up from the ground.
    parts.push([new THREE.BoxGeometry(2.6, TOP_Y, 1.4).translate(0, TOP_Y / 2, TOP_Z - 0.2), STONE_LIGHT])
    // The passage into the crag behind the portal.
    parts.push([new THREE.BoxGeometry(2.0, 2.7, 2.2).translate(0, TOP_Y + 1.35, TOP_Z - 1.6), STONE_DARK])

    // The portal: two square pillars, a lintel and a pointed cap, all cut stone.
    for (const side of [-1, 1]) {
      parts.push([new THREE.BoxGeometry(0.42, 2.3, 0.5).translate(side * 0.95, TOP_Y + 1.15, TOP_Z - 0.35), STONE_LIGHT])
      parts.push([new THREE.BoxGeometry(0.56, 0.18, 0.62).translate(side * 0.95, TOP_Y + 0.09, TOP_Z - 0.35), STONE_DARK])
    }
    parts.push([new THREE.BoxGeometry(2.4, 0.38, 0.6).translate(0, TOP_Y + 2.45, TOP_Z - 0.35), STONE_LIGHT])
    const cap = new THREE.CylinderGeometry(0.01, 1.3, 0.7, 4, 1)
    cap.rotateY(Math.PI / 4)
    cap.scale(1, 1, 0.35)
    parts.push([cap.translate(0, TOP_Y + 2.98, TOP_Z - 0.35), STONE_LIGHT])
    // A gold rune band across the lintel.
    parts.push([new THREE.BoxGeometry(1.6, 0.1, 0.05).translate(0, TOP_Y + 2.45, TOP_Z - 0.03), GOLD])

    // The doors, swung right open and standing against the face either side of the portal.
    for (const side of [-1, 1]) {
      parts.push([new THREE.BoxGeometry(0.78, 2.0, 0.12).translate(side * 1.6, TOP_Y + 1.0, TOP_Z - 0.55), WOOD])
      for (const y of [0.45, 1.55]) {
        parts.push([new THREE.BoxGeometry(0.8, 0.08, 0.14).translate(side * 1.6, TOP_Y + y, TOP_Z - 0.55), IRON])
      }
    }

    const merged = mergeColored(parts)
    this.hull = new THREE.Mesh(merged, stoneMaterial())
    this.hull.castShadow = true
    this.hull.receiveShadow = true
    this.group.add(this.hull)

    // The dark of the hall beyond, set back inside the portal.
    const opening = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 2.3),
      new THREE.MeshBasicMaterial({ color: 0x07060a, toneMapped: false })
    )
    opening.position.set(0, TOP_Y + 1.15, TOP_Z - 0.48)
    this.group.add(opening)
    // A warm glow deep in the hall, so the gate reads as lived-in after dark.
    this.hallMaterial = new THREE.MeshBasicMaterial({ color: 0xffa860, toneMapped: true, transparent: true, opacity: 0.5 })
    const hall = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.4), this.hallMaterial)
    hall.position.set(0, TOP_Y + 0.75, TOP_Z - 0.46)
    this.group.add(hall)
  }

  /** Stone steps from the shelf to the ground, solved between the same two points as the ramp. */
  _buildStair() {
    const parts = []
    const run = FOOT_Z - TOP_Z
    const steps = 9
    const rise = TOP_Y / steps
    const tread = run / steps
    for (let i = 0; i < steps; i++) {
      const top = TOP_Y - i * rise
      const z = TOP_Z + (i + 0.5) * tread
      parts.push([new THREE.BoxGeometry(1.8, top, tread + 0.02).translate(0, top / 2, z), i % 2 ? STONE : STONE_LIGHT])
    }
    // Low walls either side, with the edge lit like the ramp's strips.
    for (const side of [-1, 1]) {
      const len = Math.hypot(run, TOP_Y)
      const wall = new THREE.BoxGeometry(0.22, 0.35, len)
      wall.rotateX(Math.atan2(TOP_Y, run))
      wall.translate(side * 1.0, TOP_Y / 2 + 0.2, TOP_Z + run / 2)
      parts.push([wall, STONE_DARK])
    }
    this.ramp = new THREE.Mesh(mergeColored(parts), stoneMaterial())
    this.ramp.castShadow = true
    this.ramp.receiveShadow = true
    this.group.add(this.ramp)
  }

  /** Two braziers at the foot of the stair and a lantern either side of the gate. */
  _buildFires() {
    const parts = []
    const flames = []
    for (const side of [-1, 1]) {
      const x = side * 1.55
      parts.push([new THREE.CylinderGeometry(0.18, 0.26, 0.9, 8).translate(x, 0.45, FOOT_Z - 0.2), STONE_DARK])
      parts.push([new THREE.CylinderGeometry(0.36, 0.22, 0.3, 10).translate(x, 1.05, FOOT_Z - 0.2), IRON])
      flames.push(new THREE.ConeGeometry(0.24, 0.55, 7).translate(x, 1.45, FOOT_Z - 0.2))
      parts.push([new THREE.BoxGeometry(0.2, 0.28, 0.2).translate(side * 1.35, TOP_Y + 1.6, TOP_Z - 0.02), IRON])
      flames.push(new THREE.BoxGeometry(0.13, 0.18, 0.13).translate(side * 1.35, TOP_Y + 1.6, TOP_Z + 0.04))
    }
    const stands = new THREE.Mesh(mergeColored(parts), stoneMaterial())
    stands.castShadow = true
    this.group.add(stands)

    this.flameMaterial = new THREE.MeshBasicMaterial({ color: 0xffa040, toneMapped: true })
    this.flames = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(flames.map((g) => g.toNonIndexed()), false), this.flameMaterial)
    flames.forEach((g) => g.dispose())
    this.group.add(this.flames)

    // The same scorched apron as the lander's pad — here it is the worn ground at the gate.
    const apron = new THREE.Mesh(
      new THREE.CircleGeometry(this.footRadius + 2.3, 32),
      new THREE.MeshStandardMaterial({ color: 0x2f2c2a, roughness: 1, transparent: true, opacity: 0.55 })
    )
    apron.rotation.x = -Math.PI / 2
    apron.position.y = 0.05
    apron.receiveShadow = true
    this.group.add(apron)
  }

  shipDoor(out = new THREE.Vector3()) {
    this.group.updateWorldMatrix(true, false)
    return out.copy(this.doorLocal).applyMatrix4(this.group.matrixWorld)
  }

  shipAirlock(out = new THREE.Vector3()) {
    this.group.updateWorldMatrix(true, false)
    return out.copy(this.airlockLocal).applyMatrix4(this.group.matrixWorld)
  }

  update(dt, elapsed, night) {
    // Fire flickers: two sines out of step and a little noise, never a clean pulse.
    const flicker = 0.85 + 0.1 * Math.sin(elapsed * 11.3) + 0.07 * Math.sin(elapsed * 17.9 + 1.3)
    const gain = (0.9 + night * 1.6) * flicker
    this.flameMaterial.color.setRGB(2.2 * gain, 1.05 * gain, 0.35 * gain)

    this.traffic = Math.max(0, this.traffic - dt * 1.5)
    const busy = Math.min(1, this.traffic)
    this.hallMaterial.opacity = 0.25 + night * 0.45 + busy * 0.3
  }

  ping() {
    this.traffic = Math.min(2.5, this.traffic + 1)
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose()
        o.material.dispose()
      }
    })
    this.scene.remove(this.group)
  }
}

/** A faceted boulder, corners pushed in and out by position so the faces stay joined. */
function rock(r, rand, sx = 1, sy = 1, sz = 1) {
  const g = new THREE.IcosahedronGeometry(r, 1)
  const pos = g.attributes.position
  const jitter = new Map()
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`
    if (!jitter.has(key)) jitter.set(key, 0.8 + rand() * 0.35)
    const k = jitter.get(key)
    pos.setXYZ(i, pos.getX(i) * k * sx, pos.getY(i) * k * sy, pos.getZ(i) * k * sz)
  }
  g.computeVertexNormals()
  return g
}

/** Merge parts, one flat colour each, into a single vertex-coloured geometry. */
function mergeColored(list) {
  const geos = list.map(([geo, hex]) => {
    const g = geo.index ? geo.toNonIndexed() : geo
    if (g !== geo) geo.dispose()
    g.deleteAttribute('uv')
    const c = new THREE.Color(hex)
    const n = g.attributes.position.count
    const colors = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) c.toArray(colors, i * 3)
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    if (!g.attributes.normal) g.computeVertexNormals()
    return g
  })
  const merged = BufferGeometryUtils.mergeGeometries(geos, false)
  geos.forEach((g) => g.dispose())
  return merged
}

function stoneMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true })
  mat.onBeforeCompile = (shader) => withCurve(shader)
  return mat
}
