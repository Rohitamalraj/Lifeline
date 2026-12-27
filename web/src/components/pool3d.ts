// The 3D parts: a concrete pool of money, its water, coins and a life ring.
// One WebGL renderer draws every view, then copies the picture to that view's own canvas.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export const BLUE = '#0200e8', LIME = '#c9f52e', RED = '#e0301f', GOLD = '#f0b93a', AMBER = '#ff8a00'
const INNER = 1.62, FLOOR = .25, RIM = 1.9
const FOV = 28

/* ---------- shared renderer and materials ---------- */

interface Kit {
  gl: THREE.WebGLRenderer; env: THREE.Texture
  concrete: THREE.MeshStandardMaterial; steel: THREE.MeshStandardMaterial; tiles: THREE.MeshStandardMaterial
  coin: (color: string) => THREE.Material[]
}
let kit: Kit | null | undefined

function paint(size: number, draw: (c: CanvasRenderingContext2D) => void, color = true) {
  const el = document.createElement('canvas'); el.width = el.height = size
  draw(el.getContext('2d')!)
  const t = new THREE.CanvasTexture(el)
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4
  if (color) t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** Returns null when the browser has no WebGL. The page still reads fine without it. */
function getKit(): Kit | null {
  if (kit !== undefined) return kit
  try {
    const gl = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' })
    gl.toneMapping = THREE.NeutralToneMapping
    gl.shadowMap.enabled = true; gl.shadowMap.type = THREE.PCFShadowMap
    gl.setScissorTest(true)
    const pm = new THREE.PMREMGenerator(gl), env = pm.fromScene(new RoomEnvironment(), .04).texture

    const spots = Array.from({ length: 900 }, () => [Math.random() * 512, Math.random() * 512, Math.random()])
    const speckle = (c: CanvasRenderingContext2D, base: string, light: string, dark: string, pit: string) => {
      c.fillStyle = base; c.fillRect(0, 0, 512, 512)
      spots.forEach(([x, y, r], i) => { c.globalAlpha = .1; c.fillStyle = i % 2 ? light : dark; c.beginPath(); c.arc(x, y, 6 + r * 34, 0, 7); c.fill() })
      c.globalAlpha = .3
      for (let i = 0; i < 9000; i++) { c.fillStyle = i % 2 ? light : dark; c.fillRect(Math.random() * 512, Math.random() * 512, 1.3, 1.3) }
      c.globalAlpha = 1; c.fillStyle = pit
      spots.slice(0, 70).forEach(([x, y, r]) => { c.beginPath(); c.arc(x, y, .5 + r * r * r * 3, 0, 7); c.fill() })
    }
    const map = paint(512, (c) => speckle(c, '#a79d93', '#cbc3ba', '#7b7168', '#4b443e'))
    const bump = paint(512, (c) => speckle(c, '#999', '#c4c4c4', '#777', '#000'), false)
    map.repeat.set(5, 3); bump.repeat.set(5, 3)

    const tile = paint(256, (c) => {
      c.fillStyle = '#e9edf5'; c.fillRect(0, 0, 256, 256)
      for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) { c.fillStyle = ['#5f7df2', '#7f9af7', '#4a66ec', '#93abfa'][(x * 7 + y * 5 + x * y) % 4]; c.fillRect(x * 64 + 3, y * 64 + 3, 58, 58) }
    })
    tile.repeat.set(14, 2)
    const coins = new Map<string, THREE.Material[]>()
    kit = {
      gl, env,
      concrete: new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 2.2, roughness: .92, vertexColors: true }),
      steel: new THREE.MeshStandardMaterial({ color: '#dfe3e8', metalness: 1, roughness: .22 }),
      tiles: new THREE.MeshStandardMaterial({ map: tile, roughness: .25, side: THREE.BackSide }),
      coin(color) {
        if (!coins.has(color)) {
          const face = paint(256, (c) => {
            c.fillStyle = color; c.fillRect(0, 0, 256, 256)
            c.strokeStyle = '#0005'; c.lineWidth = 9; c.beginPath(); c.arc(128, 128, 101, 0, 7); c.stroke()
            c.fillStyle = '#000a'; c.font = '700 150px "Helvetica Neue", Arial, sans-serif'
            c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('$', 128, 137)
          })
          const rest = { metalness: .35, roughness: .3 }
          const side = new THREE.MeshStandardMaterial({ color, ...rest }), top = new THREE.MeshStandardMaterial({ map: face, ...rest })
          coins.set(color, [side, top, top])
        }
        return coins.get(color)!
      },
    }
  } catch { kit = null }
  return kit
}

/* ---------- models ---------- */

const coinShape = new THREE.CylinderGeometry(.27, .27, .07, 40)

/** Concrete that fades to blue near the ground. */
function fade(g: THREE.BufferGeometry, from: number, to: number) {
  const p = g.getAttribute('position'), c = new Float32Array(p.count * 3), blue = new THREE.Color(BLUE).multiplyScalar(1.7)
  for (let i = 0; i < p.count; i++) {
    const k = THREE.MathUtils.smoothstep(p.getY(i), from, to)
    c.set([blue.r + (1 - blue.r) * k, blue.g + (1 - blue.g) * k, blue.b + (1 - blue.b) * k], i * 3)
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3))
  return g
}

let shell: THREE.BufferGeometry | undefined
function basin(k: Kit) {
  const corners = [[2, -.7], [2, 1.8], [1.94, RIM], [1.68, RIM], [INNER, 1.84], [INNER, FLOOR], [.001, FLOOR]]
  const line: THREE.Vector2[] = []
  corners.forEach(([x, y], i) => {
    const [a, b] = corners[Math.max(0, i - 1)], n = Math.max(1, Math.ceil(Math.hypot(x - a, y - b) / .12))
    for (let j = 1; j <= n; j++) line.push(new THREE.Vector2(a + (x - a) * j / n, b + (y - b) * j / n))
  })
  const mesh = new THREE.Mesh(shell ??= fade(toCreasedNormals(new THREE.LatheGeometry(line, 64), .6), -.35, 1.05), k.concrete)
  const tiles = new THREE.Mesh(new THREE.CylinderGeometry(INNER - .006, INNER - .006, 1.5, 72, 1, true), k.tiles)
  tiles.position.y = FLOOR + .75; mesh.add(tiles)
  mesh.castShadow = mesh.receiveShadow = tiles.receiveShadow = true
  return mesh
}

/** The rails that make a pool read as a pool. */
function ladder(k: Kit) {
  const g = new THREE.Group()
  for (const z of [-.26, .26]) {
    const path = new THREE.CatmullRomCurve3([[2.06, 1.84], [2.06, 2.3], [1.9, 2.52], [1.62, 2.5], [1.5, 2.25], [1.5, 1.2], [1.5, .45]].map(([x, y]) => new THREE.Vector3(x, y, z)))
    g.add(new THREE.Mesh(new THREE.TubeGeometry(path, 40, .042, 10), k.steel))
  }
  for (const y of [.65, 1.05, 1.45]) {
    const rung = new THREE.Mesh(new THREE.CylinderGeometry(.034, .034, .52, 10), k.steel); rung.rotation.x = Math.PI / 2; rung.position.set(1.5, y, 0); g.add(rung)
  }
  g.traverse((o) => { o.castShadow = true })
  return g
}

export function lifeRing() {
  const g = new THREE.Group()
  const white = new THREE.MeshStandardMaterial({ color: '#fff', roughness: .38 }), red = new THREE.MeshStandardMaterial({ color: RED, roughness: .38 })
  for (let i = 0; i < 8; i++) {
    const part = new THREE.Mesh(new THREE.TorusGeometry(.92, .25, 22, 18, Math.PI / 4), i % 2 ? red : white)
    part.rotation.set(Math.PI / 2, 0, i * Math.PI / 4); part.castShadow = part.receiveShadow = true; g.add(part)
  }
  return g
}

export function coin(color: string, scale = 1) {
  const m = new THREE.Mesh(coinShape, getKit()!.coin(color)); m.scale.setScalar(scale); m.castShadow = m.receiveShadow = true
  return m
}

/** A padlock with no keyhole. */
export function padlock() {
  const k = getKit()!, g = new THREE.Group(), s = new THREE.Shape()
  s.moveTo(-.9, -.75); s.lineTo(.9, -.75); s.quadraticCurveTo(1.1, -.75, 1.1, -.55); s.lineTo(1.1, .55); s.quadraticCurveTo(1.1, .75, .9, .75)
  s.lineTo(-.9, .75); s.quadraticCurveTo(-1.1, .75, -1.1, .55); s.lineTo(-1.1, -.55); s.quadraticCurveTo(-1.1, -.75, -.9, -.75)
  const body = new THREE.ExtrudeGeometry(s, { depth: .6, bevelSize: .06, bevelThickness: .06, bevelSegments: 3 }); body.translate(0, 0, -.3)
  const uv = body.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * .2, uv.getY(i) * .3)
  const bow = new THREE.CatmullRomCurve3([[-.62, .7], [-.62, 1.25], [-.42, 1.68], [0, 1.85], [.42, 1.68], [.62, 1.25], [.62, .7]].map(([x, y]) => new THREE.Vector3(x, y, 0)))
  g.add(new THREE.Mesh(fade(body, -1, .5), k.concrete), new THREE.Mesh(new THREE.TubeGeometry(bow, 50, .15, 16), k.steel))
  g.traverse((o) => { o.castShadow = o.receiveShadow = true })
  return g
}

/* ---------- the pool, alive ---------- */

interface Flying { mesh: THREE.Mesh; v: THREE.Vector3; spin: THREE.Vector3; age: number; lands: boolean }

export class Pool {
  group = new THREE.Group()
  /** How full it should be, 0 to 1. The water moves there smoothly. */
  target = .85
  level = .85
  private k = getKit()!
  private water: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  private flat: Float32Array
  private drops: { x: number; z: number; age: number; size: number }[] = []
  private flying: Flying[] = []
  private floats: { mesh: THREE.Mesh; a: number; r: number; seed: number }[] = []
  private ring = lifeRing()
  private ringOn = false
  private ringV = 0
  private time = Math.random() * 20
  private hue = new THREE.Color(BLUE)

  constructor() {
    const grid = new THREE.RingGeometry(.001, INNER, 64, 22).rotateX(-Math.PI / 2)
    this.flat = Float32Array.from(grid.getAttribute('position').array)
    this.water = new THREE.Mesh(grid, new THREE.MeshStandardMaterial({ color: BLUE, roughness: .16, metalness: .12 }))
    this.water.receiveShadow = true
    this.ring.visible = false
    const rails = ladder(this.k); rails.rotation.y = .62
    this.group.add(basin(this.k), rails, this.water, this.ring)
    for (let i = 0; i < 9; i++) {
      const mesh = coin(GOLD); this.group.add(mesh)
      this.floats.push({ mesh, a: i * 2.4, r: .45 + (i % 4) * .27, seed: i * 1.7 })
    }
  }

  get surface() { return FLOOR + .1 + this.level * 1.3 }
  tint(color: string) { this.hue.set(color) }
  paintNow() { this.water.material.color.copy(this.hue) }

  /** Someone takes money out. `toward` is an angle on screen: 0 is right, pi is left, 1.5 pi is away from us. */
  leave(toward = Math.random() * 6.28, color = GOLD) {
    const mesh = coin(color, .01), a = Math.random() * 6.28
    mesh.position.set(Math.cos(a) * .6, this.surface, Math.sin(a) * .6)
    this.splash(mesh.position.x, mesh.position.z, .5)
    toward += this.group.rotation.y
    this.add(mesh, new THREE.Vector3(Math.cos(toward) * 1.9, 5.4 + Math.random(), Math.sin(toward) * 1.9), false)
  }
  /** Money arrives from above. */
  arrive(color = LIME) {
    const mesh = coin(color, .01), a = Math.random() * 6.28, r = Math.random() * .5
    mesh.position.set(Math.cos(a) * r, 5.4, Math.sin(a) * r)
    this.add(mesh, new THREE.Vector3(0, -1.5, 0), true)
  }
  throwRing(on: boolean) {
    if (on === this.ringOn) return
    this.ringOn = on
    if (on) { this.ring.visible = true; this.ring.position.set(0, 5.5, 0); this.ring.rotation.set(.3, 0, .2); this.ringV = -1 }
  }

  private add(mesh: THREE.Mesh, v: THREE.Vector3, lands: boolean) {
    mesh.rotation.set(Math.random() * 6, 0, Math.random() * 6); this.group.add(mesh)
    this.flying.push({ mesh, v, lands, age: 0, spin: new THREE.Vector3(3 + Math.random() * 4, 1, 2 + Math.random() * 3) })
  }
  private splash(x: number, z: number, size: number) { this.drops.push({ x, z, size, age: 0 }); if (this.drops.length > 7) this.drops.shift() }

  private height(x: number, z: number) {
    const t = this.time
    let y = .022 * Math.sin(x * 3.1 + t * 1.6) + .02 * Math.sin(z * 3.7 - t * 1.3 + x)
    for (const d of this.drops) {
      const q = Math.hypot(x - d.x, z - d.z) - d.age * 1.7
      y += .17 * d.size * Math.exp(-d.age * 1.7) * Math.cos(q * 9) * Math.exp(-q * q * 7)
    }
    return y
  }

  tick(dt: number) {
    this.time += dt
    this.level += (this.target - this.level) * (1 - Math.exp(-dt * 1.9))
    this.water.material.color.lerp(this.hue, 1 - Math.exp(-dt * 3))
    for (const d of this.drops) d.age += dt
    const top = this.surface, p = this.water.geometry.getAttribute('position') as THREE.BufferAttribute
    for (let i = 0; i < p.count; i++) p.setY(i, this.height(this.flat[i * 3], this.flat[i * 3 + 2]))
    p.needsUpdate = true; this.water.geometry.computeVertexNormals(); this.water.position.y = top

    this.floats.forEach((f, i) => {
      const a = f.a + this.time * .09, r = f.r + (this.ringOn && f.r < 1.2 ? .35 : 0), x = Math.cos(a) * Math.min(1.3, r), z = Math.sin(a) * Math.min(1.3, r)
      const size = i < Math.round(this.level * 9.5) ? 1 : .001
      f.mesh.scale.setScalar(f.mesh.scale.x + (size - f.mesh.scale.x) * Math.min(1, dt * 5))
      f.mesh.visible = f.mesh.scale.x > .02
      f.mesh.position.set(x, top + this.height(x, z) + .035, z)
      f.mesh.rotation.set(Math.sin(this.time * 1.4 + f.seed) * .16, f.seed, Math.cos(this.time * 1.1 + f.seed) * .16)
    })

    this.flying = this.flying.filter((f) => {
      f.age += dt; f.v.y -= 6.6 * dt; f.mesh.position.addScaledVector(f.v, dt)
      f.mesh.rotation.x += f.spin.x * dt; f.mesh.rotation.z += f.spin.z * dt
      f.mesh.scale.setScalar(Math.min(1, f.age * 5))
      const wet = f.lands && f.mesh.position.y < top
      if (wet) this.splash(f.mesh.position.x, f.mesh.position.z, .8)
      if (!wet && f.age < 3) return true
      this.group.remove(f.mesh); return false
    })

    const r = this.ring
    if (this.ringOn) {
      const rest = top + .07 + this.height(0, 0) * .5
      if (r.position.y > rest + .02 && this.ringV <= 0) {
        this.ringV -= 7 * dt; r.position.y += this.ringV * dt
        if (r.position.y <= rest) { r.position.y = rest; this.ringV = 1; this.splash(0, 0, 2.4) }
      } else r.position.y = rest
      const settle = this.ringV > 0 ? Math.min(1, dt * 4) : 0
      r.rotation.x += (Math.sin(this.time * 1.2) * .06 - r.rotation.x) * settle; r.rotation.z += (Math.cos(this.time) * .06 - r.rotation.z) * settle
      r.rotation.y += dt * .25
    } else if (r.visible) { r.position.y += dt * 4; if (r.position.y > 6) r.visible = false }
  }
}

/** The whole idea in twelve seconds: people leave, the pool runs low, Lifeline fills it. */
export function story(pool: Pool, length = 12) {
  let t = 0
  const cues: [number, () => void][] = []
  for (let i = 0; i < 14; i++) cues.push([1.2 + i * .27, () => { pool.leave(Math.PI * (1.12 + (i * .37) % .8)); pool.target = .85 - (i + 1) * .055 }])
  cues.push([5.3, () => pool.throwRing(true)])
  for (let i = 0; i < 14; i++) cues.push([6.2 + i * .2, () => { pool.arrive(); pool.target = Math.min(.85, .1 + (i + 1) * .055) }])
  cues.push([length - 1, () => pool.throwRing(false)])
  return (dt: number) => {
    const from = t; t += dt
    for (const [at, go] of cues) if (at >= from && at < t) go()
    if (t >= length) t -= length
    pool.tick(dt)
  }
}

/* ---------- views ---------- */

export interface Shot {
  /** Called every frame. */
  tick: (dt: number, t: number) => void
  root: THREE.Object3D
  /** Width of the subject and its centre, as shares of the canvas. `span` is the subject's width in world units. */
  frame: (w: number, h: number) => { size: number; x: number; y: number }
  span: number
  /** Camera height angle, and the height it looks at. */
  lift?: number
  look?: number
  mouse?: boolean
}

/** `over` draws on top of what's there, at that share of full resolution. */
export interface View { step: (dt: number) => void; draw: (c: CanvasRenderingContext2D, w: number, h: number, over?: number) => void }

/** Turns a shot into something that can be stepped and drawn onto any 2D canvas. */
export function makeView(build: () => Shot): View | null {
  const k = getKit()
  if (!k) return null
  const shot = build(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(FOV, 1, .1, 100)
  scene.environment = k.env; scene.environmentIntensity = .62
  const sun = new THREE.DirectionalLight('#fff4e6', 2.5); sun.position.set(-3.5, 7, 4.5); sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024); sun.shadow.radius = 4; sun.shadow.normalBias = .03
  Object.assign(sun.shadow.camera, { left: -3.6, right: 3.6, top: 3.6, bottom: -3.6, near: 1, far: 18 })
  scene.add(sun, sun.target, shot.root)
  let t = 0, yaw = 0, tip = 0
  return {
    step(dt) { t += dt; shot.tick(dt, t) },
    draw(c, W, H, over) {
      const w = Math.round(W * (over ?? 1)), h = Math.round(H * (over ?? 1))
      const at = shot.frame(w, h), look = shot.look ?? .95
      const far = shot.span / (at.size * w) * h / (2 * Math.tan(FOV * Math.PI / 360))
      if (shot.mouse) { yaw += (pointer.x * .35 - yaw) * .06; tip += (pointer.y * .1 - tip) * .06 }
      const lift = (shot.lift ?? .56) + tip
      camera.aspect = w / h
      camera.position.set(Math.sin(yaw) * Math.cos(lift) * far, look + Math.sin(lift) * far, Math.cos(yaw) * Math.cos(lift) * far)
      camera.lookAt(0, look, 0)
      camera.setViewOffset(w, h, (.5 - at.x) * w, (.5 - at.y) * h, w, h)
      const gl = k.gl, size = gl.getSize(new THREE.Vector2())
      if (size.x < w || size.y < h) gl.setSize(Math.max(w, size.x), Math.max(h, size.y), false)
      gl.setViewport(0, 0, w, h); gl.setScissor(0, 0, w, h); gl.render(scene, camera)
      if (!over) c.clearRect(0, 0, W, H)
      c.drawImage(gl.domElement, 0, gl.domElement.height - h, w, h, 0, 0, W, H)
    },
  }
}

const pointer = { x: 0, y: 0 }
if (typeof window !== 'undefined') addEventListener('pointermove', (e) => { pointer.x = e.clientX / innerWidth * 2 - 1; pointer.y = e.clientY / innerHeight * 2 - 1 })
