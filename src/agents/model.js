import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

// All dimensions are relative to the existing rig's helmet radius. These accessories
// remain merged and instanced: rounder silhouettes do not add per-agent draw calls.
export const VISOR_OPENING = Math.asin(0.76)
export const SCREEN_RADIUS = 0.69
export const SCREEN_DEPTH = 0.46
export const SCREEN_BULGE = 0.09

function colored(geo, hex) {
  const c = new THREE.Color(hex), colors = new Float32Array(geo.attributes.position.count * 3)
  for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i)
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geo
}

function merge(parts) {
  // Flatten for merging, then weld identical attributes back into shared vertices.
  const flat = parts.map(g => g.index ? g.toNonIndexed() : g)
  const combined = mergeGeometries(flat, false)
  combined.deleteAttribute('uv')
  const merged = mergeVertices(combined, 1e-5)
  combined.dispose()
  for (const g of new Set([...parts, ...flat])) g.dispose()
  return merged
}

export function helmetGeometry(R) {
  const shell = new THREE.SphereGeometry(R, 32, 18, 0, Math.PI * 2, VISOR_OPENING, Math.PI - VISOR_OPENING)
  shell.rotateX(Math.PI / 2)
  const parts = [colored(shell, 0xffffff)]
  const front = Math.cos(VISOR_OPENING) * R, back = SCREEN_DEPTH * R
  const wall = new THREE.CylinderGeometry(R * 0.76, R * SCREEN_RADIUS, front - back, 32, 1, true)
  wall.rotateX(Math.PI / 2); wall.translate(0, 0, (front + back) / 2)
  // The cavity is viewed from inside its wall, not from outside a cylinder.
  const ix = wall.index.array, normals = wall.attributes.normal
  for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]]
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, -normals.getX(i), -normals.getY(i), -normals.getZ(i))
  parts.push(colored(wall, 0x182033))
  const seal = new THREE.TorusGeometry(R * 0.76, R * 0.012, 4, 40)
  seal.translate(0, 0, front)
  parts.push(colored(seal, 0x69768b))
  // One flat-faced cylinder per ear. Only the very edge is softly rounded;
  // there is no separate socket, inset cap, or broad chamfer.
  const earRadius = R * 0.21, earHalfDepth = R * 0.055, edgeRadius = R * 0.009
  const earProfile = [new THREE.Vector2(0, -earHalfDepth)]
  for (let i = 0; i <= 4; i++) {
    const angle = i / 4 * Math.PI / 2
    earProfile.push(new THREE.Vector2(earRadius - edgeRadius + edgeRadius * Math.sin(angle),
      -earHalfDepth + edgeRadius * (1 - Math.cos(angle))))
  }
  for (let i = 0; i <= 4; i++) {
    const angle = i / 4 * Math.PI / 2
    earProfile.push(new THREE.Vector2(earRadius - edgeRadius + edgeRadius * Math.cos(angle),
      earHalfDepth - edgeRadius + edgeRadius * Math.sin(angle)))
  }
  earProfile.push(new THREE.Vector2(0, earHalfDepth))
  for (const side of [-1, 1]) {
    const ear = new THREE.LatheGeometry(earProfile, 32)
    ear.rotateZ(-side * Math.PI / 2); ear.translate(side * R, 0, -R * 0.06)
    parts.push(colored(ear, 0xf4f5f7))
  }
  return merge(parts)
}

export function visorGeometry(R) {
  const cap = new THREE.SphereGeometry(R * 1.012, 32, 10, 0, Math.PI * 2, 0, VISOR_OPENING)
  cap.rotateX(Math.PI / 2)
  // A rolled glass edge supplies a little actual thickness and a grazing reflection.
  // Merge into the existing visor draw; no second transparent pane or scene pass.
  const edge = new THREE.TorusGeometry(R * 0.742, R * 0.016, 8, 48)
  edge.translate(0, 0, R * 0.694)
  const geometry = mergeGeometries([cap, edge], false)
  cap.dispose(); edge.dispose()
  return geometry
}

export function screenGeometry(R) {
  // Concentric rings give the display a shallow convex surface, with UVs projected
  // onto its face. The rim still meets the cavity exactly; only the centre bulges.
  const segments = 48, rings = 8, positions = [], uvs = [], indices = []
  for (let ring = 0; ring <= rings; ring++) {
    const radius = ring / rings
    for (let i = 0; i <= segments; i++) {
      const angle = i / segments * Math.PI * 2
      const x = Math.cos(angle) * radius, y = Math.sin(angle) * radius
      positions.push(x * R * SCREEN_RADIUS, y * R * SCREEN_RADIUS,
        R * (SCREEN_DEPTH + SCREEN_BULGE * (1 - radius * radius)))
      uvs.push(x * 0.5 + 0.5, y * 0.5 + 0.5)
      if (ring < rings && i < segments) {
        const a = ring * (segments + 1) + i, b = a + segments + 1
        if (ring > 0) indices.push(a, b, a + 1)
        indices.push(b, b + 1, a + 1)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

// ── dwarf crew ──────────────────────────────────────────────────────────────────────
//
// The other look the crew can wear. Same head bone, same `R` as the helmet, so every
// placement in astronauts.js holds; +Z is the front of the face, as it is for the visor.

const SKIN = 0xe0a882
const BEARD = 0x8a4b2a

function ellipsoid(r, sx, sy, sz, x, y, z, hex, ws = 20, hs = 14) {
  const g = new THREE.SphereGeometry(r, ws, hs)
  g.scale(sx, sy, sz)
  g.translate(x, y, z)
  return colored(g, hex)
}

/**
 * Face, nose, eyes and a beard down to the chest. Painted per vertex and drawn untinted:
 * the suit colour goes on the hat and the tunic, not on the skin.
 */
export function dwarfHeadGeometry(R) {
  const parts = [
    ellipsoid(R * 0.62, 1, 1, 0.95, 0, -R * 0.05, 0, SKIN),
    // Nose: big and round, the thing that says "dwarf" from across the colony.
    ellipsoid(R * 0.17, 1, 1.05, 1, 0, -R * 0.08, R * 0.62, 0xd98f6c, 12, 8),
    // Eyes, just under the brim.
    ellipsoid(R * 0.07, 1, 1.3, 0.6, -R * 0.2, R * 0.1, R * 0.55, 0x1b1410, 8, 6),
    ellipsoid(R * 0.07, 1, 1.3, 0.6, R * 0.2, R * 0.1, R * 0.55, 0x1b1410, 8, 6),
    // Bushy brows.
    ellipsoid(R * 0.13, 1.4, 0.45, 0.6, -R * 0.21, R * 0.22, R * 0.53, BEARD, 8, 6),
    ellipsoid(R * 0.13, 1.4, 0.45, 0.6, R * 0.21, R * 0.22, R * 0.53, BEARD, 8, 6),
    // Moustache, two lobes either side of the nose.
    ellipsoid(R * 0.2, 1.25, 0.55, 0.7, -R * 0.17, -R * 0.24, R * 0.55, BEARD, 10, 8),
    ellipsoid(R * 0.2, 1.25, 0.55, 0.7, R * 0.17, -R * 0.24, R * 0.55, BEARD, 10, 8),
    // The beard: a broad drop from the jaw down over the chest, and the sides of the jaw.
    ellipsoid(R * 0.6, 1, 1.2, 0.62, 0, -R * 0.62, R * 0.3, BEARD),
    ellipsoid(R * 0.32, 0.8, 1.6, 0.6, 0, -R * 1.1, R * 0.38, BEARD, 12, 10),
    ellipsoid(R * 0.48, 1.25, 0.9, 0.95, 0, -R * 0.3, -R * 0.02, BEARD),
    // Hair under the hat at the back, so the crew walking away is not a row of bald heads.
    ellipsoid(R * 0.6, 1.06, 0.95, 0.9, 0, -R * 0.02, -R * 0.12, BEARD),
  ]
  return merge(parts)
}

/** A miner's helmet: dome, brim, and the bracket the lamp sits in. Tinted by the suit. */
export function minerHatGeometry(R) {
  const dome = new THREE.SphereGeometry(R * 0.68, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2)
  dome.scale(1, 0.9, 1.02)
  dome.translate(0, R * 0.12, 0)
  const brim = new THREE.CylinderGeometry(R * 0.8, R * 0.82, R * 0.06, 32)
  brim.translate(0, R * 0.13, R * 0.04)
  const ridge = new THREE.TorusGeometry(R * 0.5, R * 0.045, 6, 24, Math.PI)
  ridge.rotateY(Math.PI / 2)
  ridge.translate(0, R * 0.14, 0)
  const bracket = new THREE.CylinderGeometry(R * 0.15, R * 0.17, R * 0.12, 16)
  bracket.rotateX(Math.PI / 2)
  bracket.translate(0, R * 0.42, R * 0.6)
  return merge([
    colored(dome, 0xffffff),
    colored(brim, 0xe8e8e8),
    colored(ridge, 0xd0d0d0),
    colored(bracket, 0x3a3a3e),
  ])
}

/** A rolled sack slung on the back. */
export function sackGeometry(R) {
  const sack = ellipsoid(R * 0.5, 0.95, 1.05, 0.62, 0, 0, 0, 0x9b7a50)
  const tie = new THREE.TorusGeometry(R * 0.2, R * 0.05, 6, 16)
  tie.rotateX(Math.PI / 2)
  tie.translate(0, R * 0.48, 0)
  const neck = ellipsoid(R * 0.18, 1, 0.9, 0.8, 0, R * 0.6, 0, 0x9b7a50, 10, 8)
  return merge([sack, colored(tie, 0x5a3d22), neck])
}

/** A pickaxe, in the hand's frame the way the hammer is: shaft up +Y, head across X. */
export function pickaxeGeometry(R) {
  const shaft = colored(new THREE.CylinderGeometry(R * 0.05, R * 0.065, R * 1.25, 6), 0x8a6440)
  shaft.translate(0, R * 0.28, 0)
  const parts = [shaft]
  for (const side of [1, -1]) {
    const blade = new THREE.ConeGeometry(R * 0.11, R * 0.7, 6)
    blade.translate(0, R * 0.35, 0)
    // Point it out sideways, then droop the tip back toward the handle.
    blade.rotateZ(-side * (Math.PI / 2 + 0.32))
    blade.translate(0, R * 0.88, 0)
    parts.push(colored(blade, 0x9aa0a8))
  }
  const collar = new THREE.CylinderGeometry(R * 0.1, R * 0.1, R * 0.18, 8)
  collar.translate(0, R * 0.88, 0)
  parts.push(colored(collar, 0x6d7279))
  return merge(parts)
}
