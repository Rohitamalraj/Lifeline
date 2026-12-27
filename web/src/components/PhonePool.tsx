'use client'
// The pool inside each phone. Its water follows the real pool on testnet.
import { useEffect, useRef } from 'react'
import { AMBER, BLUE, GOLD, LIME, Pool } from './pool3d.ts'
import { run } from './Scene.tsx'

/** Not to scale: a straight scale would make $10,000 and $100,000 both look empty. */
const depth = (cash: number) => Math.min(.92, Math.sqrt(cash / 420_000))

export function PhonePool({ cash, lent, ring }: { cash: number; lent: number; ring: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const now = useRef({ cash, lent, ring }), pool = useRef<Pool>(null), redraw = useRef(() => {})

  useEffect(() => run(ref.current!, () => {
    const p = pool.current = new Pool(), s = now.current
    p.level = p.target = depth(s.cash); p.tint(s.lent >= 95 ? AMBER : BLUE); p.paintNow(); p.throwRing(s.ring)
    return { root: p.group, span: 4, lift: .72, look: .95, frame: () => ({ size: .43, x: .5, y: .5 }), tick(dt) { p.tick(dt); p.group.rotation.y += dt * .07 } }
  }, (go) => { redraw.current = go }), [])

  useEffect(() => {
    const p = pool.current, was = now.current
    now.current = { cash, lent, ring }
    if (!p) return
    const timers: ReturnType<typeof setTimeout>[] = [], later = (ms: number, go: () => void) => { timers.push(setTimeout(go, ms)) }
    const leaving = ring && !was.ring ? true : cash < was.cash, coming = ring && !was.ring ? true : cash > was.cash
    if (ring && !was.ring) p.throwRing(true)
    if (!ring && was.ring) later(1200, () => p.throwRing(false))
    if (coming) for (let i = 0; i < 9; i++) later(900 + i * 130, () => p.arrive(ring ? LIME : GOLD))
    if (leaving) for (let i = 0; i < 7; i++) later((ring ? 2100 : 0) + i * 150, () => p.leave(3.1 + i * .12, GOLD))
    p.target = depth(cash); p.tint(lent >= 95 ? AMBER : BLUE)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { timers.forEach(clearTimeout); p.throwRing(ring); redraw.current(); return }
    return () => timers.forEach(clearTimeout)
  }, [cash, lent, ring])

  return <canvas ref={ref} aria-hidden="true" />
}
