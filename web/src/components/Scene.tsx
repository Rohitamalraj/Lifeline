'use client'
// Puts a 3D shot on the page. It only runs while it's on screen.
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { coin, GOLD, lifeRing, LIME, makeView, padlock, Pool, RED, story, type Shot } from './pool3d.ts'

const middle = (size: number, y = .5) => () => ({ size, x: .5, y })

function stack(n: number, color: string) {
  const g = new THREE.Group()
  for (let i = 0; i < n; i++) { const m = coin(color); m.position.set(Math.sin(i * 7) * .025, i * .075, Math.cos(i * 5) * .025); m.rotation.y = i * 1.3; g.add(m) }
  return g
}

const SHOTS = {
  /** The hero. It sits low, so the bottom runs off the screen. */
  hero(): Shot {
    const pool = new Pool(), play = story(pool)
    return {
      root: pool.group, span: 4, lift: .52, mouse: true,
      tick(dt) { play(dt); pool.group.rotation.y += dt * .05 },
      frame: (w, h) => w < h ? { size: .8, x: .5, y: .37 } : { size: Math.min(.44, .86 * h / w), x: .5, y: .73 },
    }
  },
  /** Join: a safety deposit piles up inside the ring. */
  join(): Shot {
    const g = new THREE.Group(), ring = lifeRing(), coins = Array.from({ length: 9 }, () => coin(LIME, 1.5))
    ring.position.y = .25; g.add(ring, ...coins)
    return {
      root: g, span: 2.4, look: .6, lift: .42, frame: middle(.42, .56),
      tick(dt, t) {
        g.rotation.y += dt * .3
        coins.forEach((m, i) => {
          const fall = Math.max(0, 1 - Math.max(0, t % 5.5 - i * .33) / .5), left = Math.max(0, t % 5.5 - 4.9) * 9
          m.position.set(0, .05 + i * .108 + fall * fall * 3.4 + left * left, 0); m.visible = fall < 1
        })
      },
    }
  },
  /** Help: the pool is low, then it isn't. */
  help(): Shot {
    const pool = new Pool(); pool.level = pool.target = .12
    let n = 0
    return {
      root: pool.group, span: 4, look: 1.25, lift: .62, frame: middle(.52, .54),
      tick(dt, t) {
        const at = t % 7
        pool.group.rotation.y += dt * .08
        if (at < .8) { pool.target = .1; pool.throwRing(false); n = 0 } else if (at < 6) pool.throwRing(true)
        if (at > 1.7 && n < 13 && at > 1.7 + n * .2) { n++; pool.arrive(); pool.target = .1 + n * .06 }
        pool.tick(dt)
      },
    }
  },
  /** Repay: coins hop from the pool back to the fund. */
  repay(): Shot {
    const g = new THREE.Group(), pool = new Pool(), fund = lifeRing(), coins = Array.from({ length: 7 }, () => coin(LIME, 1.15))
    pool.group.scale.setScalar(.72); pool.group.position.x = -1.6; pool.level = pool.target = .8
    fund.position.set(1.95, .25, 0); g.add(pool.group, fund, ...coins)
    return {
      root: g, span: 6.2, look: .9, lift: .5, frame: middle(.84, .52),
      tick(dt, t) {
        pool.tick(dt)
        fund.rotation.y += dt * .3
        coins.forEach((m, i) => {
          const k = (t * .3 + i / 7) % 1
          m.position.set(-1.6 + 3.55 * k, 1.1 * (1 - k) + .15 + Math.sin(k * Math.PI) * 1.7, 0)
          m.rotation.set(0, 0, -k * 9); m.scale.setScalar(1.15 * Math.min(1, k * 9, (1 - k) * 9))
        })
      },
    }
  },
  /** Small pictures beside the reasons. */
  ready(): Shot {
    const pool = new Pool(); pool.throwRing(true)
    for (let i = 0; i < 80; i++) pool.tick(.04)
    return { root: pool.group, span: 4, look: .95, lift: .7, frame: middle(.84), tick(dt) { pool.tick(dt); pool.group.rotation.y += dt * .3 } }
  },
  lock(): Shot {
    const g = padlock()
    return { root: g, span: 2.3, look: .5, lift: .12, frame: middle(.52, .53), tick(_, t) { g.rotation.y = Math.sin(t * .8) * .6 } }
  },
  loss(): Shot {
    const g = new THREE.Group(), before = stack(20, GOLD), after = stack(14, RED)
    before.position.x = -.36; after.position.x = .36; g.add(before, after)
    return { root: g, span: 1.4, look: .7, lift: .32, frame: middle(.62), tick(_, t) { g.rotation.y = Math.sin(t * .6) * .35 } }
  },
}

export function Scene({ shot, label, className }: { shot: keyof typeof SHOTS; label?: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => run(ref.current!, SHOTS[shot]), [shot])
  return <canvas ref={ref} className={className} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
}

/** Draws a shot onto a canvas while it's visible. Returns the clean-up.
 * With reduced motion it draws one frame, and `stillReady` gets a function that draws a fresh one. */
export function run(el: HTMLCanvasElement, build: () => Shot, stillReady?: (redraw: () => void) => void) {
  const view = makeView(build), c = el.getContext('2d')!
  if (!view) return
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  // Slower machines get fewer pixels instead of fewer frames.
  let id = 0, last = 0, detail = Math.min(1.5, devicePixelRatio), slow = 0, frames = 0
  const size = () => {
    const d = detail, w = Math.max(2, Math.round(el.clientWidth * d)), h = Math.max(2, Math.round(el.clientHeight * d))
    if (el.width !== w || el.height !== h) { el.width = w; el.height = h }
  }
  const loop = (now: number) => {
    if (now - last > 21) slow++
    if (++frames === 40) { if (slow > 20 && detail > .75) detail = Math.max(.75, detail * .84); slow = frames = 0 }
    view.step(Math.max(0, Math.min(.05, (now - last) / 1000))); last = now
    size(); view.draw(c, el.width, el.height)
    id = requestAnimationFrame(loop)
  }
  // Without motion, show one frame from the middle of the action.
  const once = () => { for (let i = 0; i < 90; i++) view.step(.04); size(); view.draw(c, el.width, el.height) }
  if (still) stillReady?.(once)
  const io = new IntersectionObserver(([e]) => {
    cancelAnimationFrame(id)
    if (!e.isIntersecting) return
    if (still) once(); else { last = performance.now(); id = requestAnimationFrame(loop) }
  })
  io.observe(el)
  return () => { cancelAnimationFrame(id); io.disconnect() }
}
