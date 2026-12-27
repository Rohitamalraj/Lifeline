'use client'
// The looping film in the hero. Drawn live, so there is no video to load.
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { coin, lifeRing, makeView, Pool, type View } from './pool3d.ts'

const W = 1280, H = 720, LEN = 3.6
const LIME = '#d4ff45', GREEN = '#1d3533'
const ease = (t: number) => { t = Math.min(1, Math.max(0, t)); return t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2 }
const out = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 4

type C = CanvasRenderingContext2D
interface Fonts { sans: string; mono: string }

function ring(c: C, x: number, y: number, r: number, w: number, color: string, turn = 0) {
  c.strokeStyle = color; c.lineWidth = w
  for (let i = 0; i < 4; i++) {
    c.beginPath(); c.arc(x, y, r, turn + i * Math.PI / 2 + .07, turn + (i + 1) * Math.PI / 2 - .07); c.stroke()
  }
}

/** Five parts slide in as a row, then spread out and connect. */
function network(c: C, t: number, f: Fonts) {
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H)
  c.strokeStyle = '#3a3a3a'; c.lineWidth = 1.5
  for (let x = 40; x < W; x += 171) for (let y = 40; y < H; y += 160) {
    c.beginPath(); c.moveTo(x - 7, y); c.lineTo(x + 7, y); c.moveTo(x, y - 7); c.lineTo(x, y + 7); c.stroke()
  }
  const tiles: [string, number, number, string, string][] = [
    ['SAVERS', 200, 150, '#c9e8d2', '#000'], ['LENDING POOL', 1010, 130, LIME, '#000'],
    ['PRICE FEEDS', 1130, 470, '#fff', '#000'], ['INSURANCE', 640, 590, '#f03a2e', '#fff'], ['BORROWERS', 160, 500, '#8f7bf0', '#000'],
  ]
  const spread = ease((t - 1.1) / .8)
  const at = tiles.map(([, x, y], i) => {
    const slide = 1500 * (1 - out(t / .9 - i * .08))
    return [(190 + i * 225 + slide) * (1 - spread) + x * spread, 360 * (1 - spread) + y * spread]
  })
  c.strokeStyle = `rgba(255,255,255,${.55 * ease((t - 1.8) / .5)})`; c.lineWidth = 1.5
  at.forEach(([x, y], i) => {
    const [nx, ny] = at[(i + 1) % 5]
    c.beginPath(); c.moveTo(x, y); c.lineTo(nx, ny); c.moveTo(x, y); c.lineTo(640, 350); c.stroke()
  })
  tiles.forEach(([name, , , bg, ink], i) => {
    const [x, y] = at[i], s = 150 + 40 * (1 - spread)
    c.fillStyle = bg; c.fillRect(x - s / 2, y - s / 2, s, s)
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.strokeRect(x - s / 2 - 7, y - s / 2 - 7, s + 14, s + 14)
    c.strokeStyle = ink; c.lineWidth = 7; c.beginPath()
    if (i === 0) for (const k of [-32, 0, 32]) { c.moveTo(x + k + 11, y - 12); c.arc(x + k, y - 12, 11, 0, 7); c.moveTo(x + k - 13, y + 32); c.lineTo(x + k + 13, y + 32) }
    if (i === 1) for (const k of [-22, 0, 22]) { c.moveTo(x - 42, y + k); c.bezierCurveTo(x - 14, y + k - 24, x + 14, y + k + 24, x + 42, y + k) }
    if (i === 2) { c.moveTo(x - 44, y + 26); c.lineTo(x - 14, y - 6); c.lineTo(x + 8, y + 12); c.lineTo(x + 44, y - 30) }
    if (i === 3) { c.moveTo(x, y - 42); c.lineTo(x + 36, y - 26); c.quadraticCurveTo(x + 34, y + 24, x, y + 44); c.quadraticCurveTo(x - 34, y + 24, x - 36, y - 26); c.closePath() }
    if (i === 4) { c.moveTo(x - 36, y - 16); c.lineTo(x + 34, y - 16); c.lineTo(x + 16, y - 34); c.moveTo(x + 36, y + 16); c.lineTo(x - 34, y + 16); c.lineTo(x - 16, y + 34) }
    c.stroke()
    c.font = `500 19px ${f.mono}`; const w = c.measureText(name).width
    c.fillStyle = '#000'; c.fillRect(x - s / 2 - 8, y + s / 2 - 3, w + 14, 27)
    c.fillStyle = '#fff'; c.textAlign = 'left'; c.fillText(name, x - s / 2 - 2, y + s / 2 + 17)
  })
  const pop = out((t - 1.7) / .5)
  if (pop > 0) {
    c.globalAlpha = pop; c.textAlign = 'center'; c.font = `700 112px ${f.sans}`; c.letterSpacing = '-5px'
    const w = c.measureText('lifeline').width
    c.fillStyle = '#000'; c.fillRect(640 - w / 2 - 14, 300, w + 28, 106)
    c.fillStyle = '#fff'; c.fillText('lifeline', 640, 386); c.letterSpacing = '0px'; c.globalAlpha = 1
  }
}

function slogan(c: C, t: number, f: Fonts) {
  c.fillStyle = LIME; c.fillRect(0, 0, W, H); c.fillStyle = GREEN; c.letterSpacing = '-5px'
  c.font = `700 118px ${f.sans}`; c.textAlign = 'left'
  const a = out(t / .7), z = out((t - .18) / .7)
  c.save(); c.beginPath(); c.rect(0, 170, W, 145); c.clip(); c.fillText('Cash runs low,', 130, 285 + 150 * (1 - a)); c.restore()
  c.save(); c.beginPath(); c.rect(0, 300, W, 150); c.clip(); c.fillText('withdrawals don’t', 290, 408 + 150 * (1 - z)); c.restore()
  c.letterSpacing = '0px'
  shots.ring?.draw(c, W, H, sharp)
}

/** One coin, kept safe by the ring. */
function coinShot(c: C) {
  c.fillStyle = GREEN; c.fillRect(0, 0, W, H)
  let g = c.createRadialGradient(640, 330, 160, 640, 330, 800); g.addColorStop(0, '#0000'); g.addColorStop(1, '#0b1716'); c.fillStyle = g; c.fillRect(0, 0, W, H)
  c.save(); c.translate(640, 640); c.scale(1, .13); g = c.createRadialGradient(0, 0, 0, 0, 0, 460); g.addColorStop(0, '#93b93ccc'); g.addColorStop(1, '#93b93c00')
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, 460, 0, 7); c.fill(); c.restore()
  shots.coin?.draw(c, W, H, sharp)
}

/** Someone asks for their money while the pool is draining. */
function ask(c: C, t: number, f: Fonts) {
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H)
  let g = c.createRadialGradient(640, 400, 40, 640, 400, 620); g.addColorStop(0, '#1512a8'); g.addColorStop(1, '#0000'); c.fillStyle = g; c.fillRect(0, 0, W, H)
  shots.pool?.draw(c, W, H, sharp)
  const w = 780 * out((t - .3) / .7); if (w < 100) return
  c.beginPath(); c.roundRect(640 - w / 2, 545, w, 110, 55); c.fillStyle = '#0a0a1ee6'; c.fill()
  g = c.createLinearGradient(250, 0, 1030, 0); g.addColorStop(0, '#69e0b0'); g.addColorStop(1, LIME); c.strokeStyle = g; c.lineWidth = 4; c.stroke()
  ring(c, 640 - w / 2 + 62, 600, 18, 12, '#fff', t)
  const text = 'Withdraw $110,000 for Ben', n = Math.floor(Math.max(0, t - .9) * 18)
  c.fillStyle = '#fff'; c.font = `500 42px ${f.sans}`; c.textAlign = 'left'
  c.fillText(text.slice(0, n) + (Math.floor(t * 3) % 2 ? '|' : ''), 640 - w / 2 + 110, 615)
}

const SCENES = [ask, network, coinShot, slogan]
/** The film is small most of the time, so its 3D is drawn at the size it's shown. */
let sharp = .5
const shots: Partial<Record<'pool' | 'coin' | 'ring', View>> = {}

/** 3D parts of the film. `clock.t` is the time inside the current scene. */
function build(clock: { t: number }) {
  const pool = new Pool(); let left = 0
  shots.pool = makeView(() => ({
    root: pool.group, span: 4, lift: .5, frame: () => ({ size: .5, x: .5, y: .47 }),
    tick(dt) {
      if (clock.t < .1) { left = 0; pool.level = pool.target = .9 }
      if (left < 12 && clock.t > .4 + left * .22) { left++; pool.leave(left * 2.4); pool.target = .9 - left * .068 }
      pool.group.rotation.y += dt * .25; pool.tick(dt)
    },
  })) ?? undefined
  const pair = new THREE.Group(), buoy = lifeRing(), big = coin('#c9f52e', 2.1)
  big.rotation.set(Math.PI / 2, Math.PI / 2, 0); const spin = new THREE.Group(); spin.add(big); pair.add(buoy, spin); buoy.rotation.x = Math.PI / 2
  shots.coin = makeView(() => ({
    root: pair, span: 2.4, lift: .08, look: 0, frame: () => ({ size: .4, x: .5, y: .46 }),
    tick() { spin.rotation.y = (1 - out(clock.t / 2.2)) * 16; pair.rotation.y = Math.sin(clock.t * 1.1) * .45; buoy.scale.setScalar(.6 + .4 * out((clock.t - .3) / .9)); buoy.rotation.y = clock.t * .4; pair.position.y = Math.sin(clock.t * 2) * .04 },
  })) ?? undefined
  const float = new THREE.Group(), last = lifeRing(); float.add(last); last.rotation.x = Math.PI / 2 - .35
  shots.ring = makeView(() => ({
    root: float, span: 2.4, lift: .1, look: 0, frame: () => ({ size: .4, x: .5, y: 1.5 - .62 * out((clock.t - .8) / 1.1) }),
    tick() { last.rotation.y = clock.t * .7 },
  })) ?? undefined
}
const VIEW = ['pool', null, 'coin', 'ring'] as const

export function Reel() {
  const ref = useRef<HTMLCanvasElement>(null)
  const [playing, setPlaying] = useState(true)
  const on = useRef(true)

  useEffect(() => {
    const el = ref.current!, c = el.getContext('2d')!, css = getComputedStyle(document.documentElement)
    const f = { sans: css.getPropertyValue('--sans') || 'sans-serif', mono: css.getPropertyValue('--mono') || 'monospace' }
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    let t = 0, last = performance.now(), id = 0, seen = true
    const clock = { t: 0 }; build(clock)
    const draw = (dt = 0) => {
      const n = Math.floor(t / LEN) % SCENES.length, name = VIEW[n]
      const want = Math.min(1, Math.max(.35, Math.ceil(el.clientWidth * devicePixelRatio / W * 8) / 8))
      if (want !== sharp || el.width !== W * want) { sharp = want; el.width = W * want; el.height = H * want }
      c.setTransform(sharp, 0, 0, sharp, 0, 0)
      clock.t = t % LEN; if (name) shots[name]?.step(dt)
      SCENES[n](c, clock.t, f)
    }
    const loop = (now: number) => {
      // The first frame can be stamped before `last`.
      id = requestAnimationFrame(loop)
      if (now - last < 30) return // film speed is plenty, and leaves the hero smooth
      const dt = Math.max(0, Math.min(.1, (now - last) / 1000)); last = now
      if (on.current && seen) { t += dt; draw(dt) }
    }
    if (still) { t = LEN + 3; on.current = false; setPlaying(false); draw() }
    id = requestAnimationFrame(loop)
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting }); io.observe(el)
    return () => { cancelAnimationFrame(id); io.disconnect() }
  }, [])

  return (
    <>
      <canvas ref={ref} width={W} height={H} role="img" aria-label="Short film: a pool runs low on cash, and Lifeline steps in" />
      <button className="play" aria-label={playing ? 'Pause the film' : 'Play the film'}
        onClick={() => { on.current = !on.current; setPlaying(on.current) }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M7 5l12 7-12 7z'} /></svg>
      </button>
    </>
  )
}
