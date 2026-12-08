import * as THREE from 'three'
import { ATLAS, CELL } from './kit.js'

/**
 * The dwarf colony's buildings: mine entrances, shaft heads, forges, halls, crystal veins
 * and ore stores — the same jobs the space base's habitats and masts do, for the other crew.
 *
 * They are built from primitives rather than loaded, but painted the way the kit is: every
 * vertex gets a UV inside one swatch of the base kit's gradient atlas. That is what lets them
 * go through the building shader untouched — one material, one draw call, the reveal sink,
 * per-swatch roughness — and it means the trim swatch is still the repo's colour. Here that
 * swatch is the ore: every crystal in a vein is the repo's accent, and it glows after dark.
 *
 * Each recipe gets the building composer (`c.geo(geometry, options)`) and a seeded RNG, and
 * returns its label, like the space recipes in buildings.js.
 */

/** Swatches the recipes paint with, by what they look like in the atlas. */
export const MINE_CELL = {
  SOOT: 0, // near-black: tunnel mouths, coal, wheels
  SLATE: CELL.SLATE,
  IRON: CELL.BLACK, // dark grey: rails, anvils, bands
  WOOD: 6, // warm brown
  ROOF: 19, // dark green: turf roofs
  SAND: 13,
  TAUPE: 14,
  STONE: 15, // dark warm grey
  EMBER: 22, // orange to magenta: forge mouths, lanterns
  ORE: CELL.TRIM, // repainted to the repo's accent by the shader
}

/** Surface response for the swatches above, merged into the building shader's table. */
export const MINE_SURFACE = {
  [MINE_CELL.SOOT]: [0.9, 0.0],
  [MINE_CELL.WOOD]: [0.85, 0.0],
  [MINE_CELL.ROOF]: [0.8, 0.0],
  [MINE_CELL.SAND]: [0.9, 0.0],
  [MINE_CELL.TAUPE]: [0.92, 0.0],
  [MINE_CELL.STONE]: [0.94, 0.0],
  [MINE_CELL.EMBER]: [0.6, 0.0],
}

/**
 * Point every vertex of a geometry into one atlas swatch. The swatches are vertical
 * gradients, light at the top, so a part's own height picks how far down the gradient it
 * sits — a rock is lit on its crown and dark at its foot without any lighting trick. The
 * column is sampled left of centre: several swatches carry a darker stripe down their right.
 */
function paint(geo, cell, lo = 0.12, hi = 0.88) {
  const col = cell % ATLAS.cols
  const row = Math.floor(cell / ATLAS.cols)
  geo.computeBoundingBox()
  const { min, max } = geo.boundingBox
  const span = Math.max(max.y - min.y, 1e-4)
  const pos = geo.attributes.position
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - min.y) / span
    uv[i * 2] = (col + 0.35) / ATLAS.cols
    uv[i * 2 + 1] = (row + hi - t * (hi - lo)) / ATLAS.rows
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return geo
}

const box = (w, h, d, cell) => paint(new THREE.BoxGeometry(w, h, d), cell)

/** A box standing on the ground at (x, z), turned by `ry`. */
function block(w, h, d, cell, x = 0, y = 0, z = 0, ry = 0) {
  const g = box(w, h, d, cell)
  g.translate(0, h / 2, 0)
  if (ry) g.rotateY(ry)
  g.translate(x, y, z)
  return g
}

/** A round beam between two points. */
const _up = new THREE.Vector3(0, 1, 0)
function beam(a, b, r, cell, sides = 6) {
  const A = new THREE.Vector3(...a)
  const B = new THREE.Vector3(...b)
  const dir = B.clone().sub(A)
  const g = new THREE.CylinderGeometry(r, r, dir.length(), sides)
  paint(g, cell, 0.3, 0.7)
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, dir.normalize()))
  const mid = A.add(B).multiplyScalar(0.5)
  g.translate(mid.x, mid.y, mid.z)
  return g
}

/**
 * A faceted boulder: an icosahedron with every corner pushed in or out. The displacement is
 * keyed on the corner's position, not the vertex, because the polyhedron repeats each corner
 * once per face — keyed by index the faces would tear apart.
 */
function rock(r, rand, cell = MINE_CELL.STONE, { sx = 1, sy = 0.8, sz = 1, detail = 0 } = {}) {
  const g = new THREE.IcosahedronGeometry(r, detail)
  const pos = g.attributes.position
  const jitter = new Map()
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`
    if (!jitter.has(key)) jitter.set(key, 0.78 + rand() * 0.4)
    const k = jitter.get(key)
    pos.setXYZ(i, pos.getX(i) * k * sx, pos.getY(i) * k * sy, pos.getZ(i) * k * sz)
  }
  g.computeVertexNormals()
  // Sit it on the ground rather than half in it.
  g.computeBoundingBox()
  g.translate(0, -g.boundingBox.min.y * 0.75, 0)
  return paint(g, cell)
}

/** A crystal: a six-sided prism with a pointed tip, leaning out from its base. */
function crystal(h, r, lean, yaw) {
  const shaft = new THREE.CylinderGeometry(r, r * 0.9, h * 0.72, 6)
  shaft.translate(0, h * 0.36, 0)
  const tip = new THREE.ConeGeometry(r, h * 0.28, 6)
  tip.translate(0, h * 0.72 + h * 0.14, 0)
  const parts = [shaft, tip].map((p) => p.toNonIndexed())
  shaft.dispose()
  tip.dispose()
  const g = mergeLocal(parts)
  paint(g, MINE_CELL.ORE, 0.05, 0.6)
  g.rotateZ(lean)
  g.rotateY(yaw)
  return g
}

function mergeLocal(parts) {
  const out = new THREE.BufferGeometry()
  for (const name of ['position', 'normal', 'uv']) {
    const size = parts[0].getAttribute(name).itemSize
    const total = parts.reduce((n, p) => n + p.getAttribute(name).count, 0)
    const data = new Float32Array(total * size)
    let offset = 0
    for (const p of parts) {
      data.set(p.getAttribute(name).array, offset)
      offset += p.getAttribute(name).array.length
    }
    out.setAttribute(name, new THREE.BufferAttribute(data, size))
  }
  for (const p of parts) p.dispose()
  return out
}

/** A wooden mine cart with a heap of the repo's ore in it, on its rails. */
function cart(c, rand, x, z, ry) {
  const tub = block(0.52, 0.28, 0.38, MINE_CELL.WOOD, 0, 0.1, 0)
  const band = block(0.54, 0.05, 0.4, MINE_CELL.IRON, 0, 0.28, 0)
  const parts = [tub, band]
  for (const sx of [-0.17, 0.17]) {
    for (const sz of [-0.2, 0.2]) {
      const w = paint(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 8), MINE_CELL.SOOT)
      w.rotateX(Math.PI / 2)
      w.translate(sx, 0.08, sz)
      parts.push(w)
    }
  }
  for (const p of parts) c.geo(p, { x, z, ry })
  for (let i = 0; i < 4; i++) {
    c.geo(rock(0.1 + rand() * 0.05, rand, MINE_CELL.ORE), { x: x + (rand() - 0.5) * 0.25, y: 0.34, z: z + (rand() - 0.5) * 0.16, ry })
  }
}

/** Two rails and their sleepers, running along +Z from `z0` to `z1`. */
function rails(c, z0, z1, x = 0) {
  const len = z1 - z0
  for (const side of [-0.15, 0.15]) {
    c.geo(block(0.035, 0.04, len, MINE_CELL.IRON, x + side, 0.04, z0 + len / 2))
  }
  for (let z = z0 + 0.1; z < z1; z += 0.22) c.geo(block(0.44, 0.04, 0.09, MINE_CELL.WOOD, x, 0, z))
}

/** A lantern on a post: the one thing at a site that lights up whatever the hour. */
function lantern(c, x, z, h = 0.9) {
  c.geo(block(0.06, h, 0.06, MINE_CELL.WOOD, x, 0, z))
  c.geo(block(0.13, 0.16, 0.13, MINE_CELL.EMBER, x, h, z), { emissive: 1 })
  c.geo(block(0.17, 0.04, 0.17, MINE_CELL.IRON, x, h + 0.16, z))
}

export const MINE_KINDS = {
  /** A timbered adit into a rocky mound, with the cart coming out on its rails. */
  mine(c, rand) {
    c.geo(rock(1.15, rand, MINE_CELL.STONE, { sx: 1.15, sy: 0.85, sz: 0.95, detail: 1 }), { z: -0.35 })
    c.geo(rock(0.45, rand, MINE_CELL.TAUPE), { x: -0.95, z: 0.35 })
    c.geo(rock(0.3, rand, MINE_CELL.STONE), { x: 0.95, z: 0.5 })
    // The mouth: a dark recess, framed by two posts and a lintel standing proud of the rock.
    c.geo(block(0.7, 0.82, 0.6, MINE_CELL.SOOT, 0, 0, 0.62))
    c.geo(block(0.13, 0.95, 0.13, MINE_CELL.WOOD, -0.42, 0, 0.95))
    c.geo(block(0.13, 0.95, 0.13, MINE_CELL.WOOD, 0.42, 0, 0.95))
    c.geo(block(1.12, 0.15, 0.17, MINE_CELL.WOOD, 0, 0.92, 0.95))
    rails(c, 0.7, 1.55)
    cart(c, rand, 0, 1.25, 0)
    lantern(c, 0.66, 1.0)
    if (rand() > 0.4) c.geo(crystal(0.45, 0.08, 0.5, 0.4), { x: -0.62, y: 0.55, z: 0.72 })
    return 'Mine'
  },

  /** A pit ringed with boulders and full of the repo's crystal, with a winch over it. */
  vein(c, rand) {
    c.geo(paint(new THREE.CylinderGeometry(0.95, 1.05, 0.08, 10), MINE_CELL.SOOT), { y: 0.04 })
    const n = 7 + Math.floor(rand() * 3)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand() * 0.4
      const r = 1.0 + rand() * 0.15
      c.geo(rock(0.26 + rand() * 0.16, rand, rand() > 0.5 ? MINE_CELL.STONE : MINE_CELL.TAUPE), {
        x: Math.cos(a) * r,
        z: Math.sin(a) * r,
        ry: a,
      })
    }
    const k = 5 + Math.floor(rand() * 4)
    for (let i = 0; i < k; i++) {
      const a = rand() * Math.PI * 2
      const d = i === 0 ? 0 : 0.2 + rand() * 0.45
      const h = i === 0 ? 1.3 : 0.45 + rand() * 0.6
      c.geo(crystal(h, 0.09 + h * 0.06, i === 0 ? 0.08 : 0.25 + rand() * 0.4, -a), {
        x: Math.cos(a) * d,
        z: Math.sin(a) * d,
        emissive: 0.25,
      })
    }
    // A winch: an A-frame over the pit's edge with a bucket on its rope.
    const wx = -0.6
    c.geo(beam([wx, 0, -0.45], [wx, 1.45, 0], 0.05, MINE_CELL.WOOD))
    c.geo(beam([wx, 0, 0.45], [wx, 1.45, 0], 0.05, MINE_CELL.WOOD))
    c.geo(beam([wx, 1.45, 0], [0.05, 1.3, 0], 0.045, MINE_CELL.WOOD))
    c.geo(beam([0.05, 1.3, 0], [0.05, 0.8, 0], 0.012, MINE_CELL.TAUPE, 4))
    c.geo(block(0.2, 0.18, 0.2, MINE_CELL.WOOD, 0.05, 0.62, 0))
    return 'Crystal vein'
  },

  /** A headframe over a shaft: a timber tower with the winding wheel turning on top. */
  shaft(c, rand) {
    c.geo(block(1.5, 0.12, 1.5, MINE_CELL.WOOD))
    c.geo(block(0.6, 0.02, 0.6, MINE_CELL.SOOT, 0, 0.12, 0))
    const top = 2.1
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.geo(beam([sx * 0.6, 0.1, sz * 0.6], [sx * 0.2, top, sz * 0.2], 0.05, MINE_CELL.WOOD))
    }
    for (const y of [0.75, 1.45]) {
      const w = 0.6 - (0.4 * (y - 0.1)) / (top - 0.1)
      for (const [a, b] of [[[-w, -w], [w, -w]], [[w, -w], [w, w]], [[w, w], [-w, w]], [[-w, w], [-w, -w]]]) {
        c.geo(beam([a[0], y, a[1]], [b[0], y, b[1]], 0.035, MINE_CELL.WOOD))
      }
    }
    c.geo(block(0.55, 0.08, 0.55, MINE_CELL.WOOD, 0, top, 0))
    // The winding wheel, authored about its own hub so the shader can turn it.
    const rim = paint(new THREE.TorusGeometry(0.36, 0.045, 6, 18), MINE_CELL.IRON)
    const spokes = [rim]
    for (let i = 0; i < 4; i++) {
      const s = box(0.7, 0.035, 0.035, MINE_CELL.IRON)
      s.rotateZ((i / 4) * Math.PI)
      spokes.push(s)
    }
    const wheel = mergeLocal(spokes.map((g) => (g.index ? g.toNonIndexed() : g)))
    c.geo(wheel, { y: top + 0.42, spin: 0.5 + rand() * 0.3 })
    c.geo(beam([0, top + 0.06, 0], [0, 0.14, 0], 0.012, MINE_CELL.TAUPE, 4))
    // The winding house beside it.
    c.geo(block(0.6, 0.55, 0.55, MINE_CELL.STONE, 1.0, 0, 0.75))
    c.geo(paint(new THREE.ConeGeometry(0.48, 0.32, 4), MINE_CELL.ROOF), { x: 1.0, y: 0.71, z: 0.75, ry: Math.PI / 4 })
    lantern(c, -0.95, 0.85, 0.8)
    return 'Mine shaft'
  },

  /** A stone furnace with its mouth glowing, a chimney, an anvil and the coal for it. */
  forge(c, rand) {
    c.geo(paint(new THREE.CylinderGeometry(0.55, 0.72, 1.15, 8), MINE_CELL.STONE), { y: 0.575, z: -0.2 })
    c.geo(paint(new THREE.CylinderGeometry(0.62, 0.62, 0.12, 8), MINE_CELL.IRON), { y: 1.2, z: -0.2 })
    c.geo(paint(new THREE.CylinderGeometry(0.17, 0.2, 0.95, 6), MINE_CELL.SLATE), { y: 1.7, z: -0.3 })
    c.geo(block(0.42, 0.4, 0.2, MINE_CELL.EMBER, 0, 0.18, 0.42), { emissive: 1 })
    c.geo(block(0.56, 0.08, 0.24, MINE_CELL.STONE, 0, 0.58, 0.42))
    // The anvil, on a stump.
    c.geo(paint(new THREE.CylinderGeometry(0.17, 0.2, 0.36, 8), MINE_CELL.WOOD), { x: 0.75, y: 0.18, z: 0.55 })
    c.geo(block(0.4, 0.12, 0.16, MINE_CELL.IRON, 0.75, 0.36, 0.55))
    c.geo(block(0.2, 0.1, 0.12, MINE_CELL.IRON, 0.75, 0.48, 0.55))
    // Coal, and a few finished ingots in the repo's colour.
    for (let i = 0; i < 5; i++) {
      c.geo(rock(0.11 + rand() * 0.07, rand, MINE_CELL.SOOT), { x: -0.75 + rand() * 0.3, z: 0.45 + rand() * 0.35 })
    }
    for (let i = 0; i < 3; i++) c.geo(block(0.24, 0.07, 0.11, MINE_CELL.ORE, -0.15 + i * 0.12, i * 0.07, 0.95, 0.2))
    return 'Forge'
  },

  /** A round stone hall with a turf roof and the repo's banner over the door. */
  hall(c, rand) {
    c.geo(paint(new THREE.CylinderGeometry(0.85, 0.92, 1.15, 8), MINE_CELL.STONE), { y: 0.575 })
    c.geo(paint(new THREE.ConeGeometry(1.08, 0.95, 8), MINE_CELL.ROOF), { y: 1.15 + 0.47 })
    c.geo(block(0.4, 0.62, 0.12, MINE_CELL.WOOD, 0, 0, 0.85))
    c.geo(block(0.5, 0.08, 0.16, MINE_CELL.WOOD, 0, 0.62, 0.86))
    c.geo(block(0.3, 0.36, 0.03, MINE_CELL.ORE, 0, 0.72, 0.95))
    c.geo(paint(new THREE.CylinderGeometry(0.12, 0.14, 0.6, 6), MINE_CELL.STONE), { x: 0.45, y: 1.75, z: -0.3 })
    if (rand() > 0.3) lantern(c, 0.55, 1.0, 0.75)
    if (rand() > 0.5) c.geo(rock(0.28, rand, MINE_CELL.TAUPE), { x: -1.0, z: 0.5 })
    return 'Hall'
  },

  /** Heaps of sorted ore, crates and barrels: where the mine's output waits. */
  store(c, rand) {
    const heaps = 2 + Math.floor(rand() * 2)
    for (let h = 0; h < heaps; h++) {
      const hx = -0.6 + h * 0.65
      const hz = -0.25 + (rand() - 0.5) * 0.4
      for (let i = 0; i < 9; i++) {
        const a = rand() * Math.PI * 2
        const d = rand() * 0.28
        c.geo(rock(0.13 + rand() * 0.06, rand, i < 3 ? MINE_CELL.STONE : MINE_CELL.ORE), {
          x: hx + Math.cos(a) * d,
          y: (0.28 - d) * 0.9,
          z: hz + Math.sin(a) * d,
        })
      }
    }
    for (let i = 0; i < 3; i++) {
      const x = 0.95 - i * 0.48
      c.geo(block(0.42, 0.38, 0.42, MINE_CELL.WOOD, x, 0, 0.65, rand() * 0.4))
      if (i === 0 && rand() > 0.3) c.geo(block(0.36, 0.32, 0.36, MINE_CELL.WOOD, x, 0.38, 0.65, rand()))
    }
    c.geo(paint(new THREE.CylinderGeometry(0.17, 0.17, 0.42, 10), MINE_CELL.WOOD), { x: -0.95, y: 0.21, z: 0.7 })
    c.geo(paint(new THREE.CylinderGeometry(0.175, 0.175, 0.04, 10), MINE_CELL.IRON), { x: -0.95, y: 0.32, z: 0.7 })
    lantern(c, 1.05, -0.55, 0.85)
    return 'Ore store'
  },
}
