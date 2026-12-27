// All page motion in one place. Without JavaScript, or with reduced motion,
// everything is simply visible.
import { useEffect, type RefObject } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'

let lenis: Lenis | null = null

export function goTo(id: string) {
  const el = document.querySelector<HTMLElement>(id)
  if (!el) return
  if (lenis) lenis.scrollTo(id === '#top' ? 0 : el, { duration: 1.6 })
  else el.scrollIntoView()
}

export function useMotion(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    gsap.registerPlugin(ScrollTrigger)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.current!.classList.add('still')
      return
    }
    const smooth = lenis = new Lenis({ lerp: .09 })
    smooth.on('scroll', ScrollTrigger.update)
    const tick = (s: number) => smooth.raf(s * 1000)
    gsap.ticker.add(tick); gsap.ticker.lagSmoothing(0)

    const ctx = gsap.context(() => {
      intro(smooth)
      hero()
      reveals()
      steps()
    }, root)

    // The page gets taller when transaction links appear.
    const ro = new ResizeObserver(() => ScrollTrigger.refresh())
    ro.observe(root.current!.querySelector('.proof')!)

    const dot = root.current!.querySelector('.cursor')
    const x = gsap.quickTo(dot, 'x', { duration: .35, ease: 'power3' }), y = gsap.quickTo(dot, 'y', { duration: .35, ease: 'power3' })
    const move = (e: PointerEvent) => { gsap.set(dot, { opacity: 1 }); x(e.clientX); y(e.clientY) }
    addEventListener('pointermove', move)
    return () => {
      removeEventListener('pointermove', move); ro.disconnect(); ctx.revert()
      gsap.ticker.remove(tick); smooth.destroy(); lenis = null
    }
  }, [root])
}

/** Stamp fades in, fills left to right, fades out. Blue opens from the centre. Then the hero assembles. */
function intro(smooth: Lenis) {
  const skip = scrollY > 60
  const t = gsap.timeline()
  t.set('.stamp', { autoAlpha: 0 })
    .set('.stamp:nth-of-type(2)', { clipPath: 'inset(0 100% 0 0)' })
    .to('.stamp:nth-of-type(1)', { autoAlpha: .3, duration: .35 })
    .set('.stamp:nth-of-type(2)', { autoAlpha: 1 })
    .to('.stamp:nth-of-type(2)', { clipPath: 'inset(0 0% 0 0)', duration: .85, ease: 'power2.inOut' }, '+=.3')
    .to('.stamp', { autoAlpha: 0, duration: .3 }, '+=.45')
    .to('.intro i:nth-of-type(1)', { yPercent: -100, duration: .75, ease: 'expo.inOut' })
    .to('.intro i:nth-of-type(2)', { yPercent: 100, duration: .75, ease: 'expo.inOut' }, '<')
    .set('.intro', { display: 'none' })
    .from('.hero .wordmark span', { yPercent: -125, duration: .9, ease: 'expo.out' }, '-=.1')
    .from('.hero .pool', { yPercent: 95, duration: 1, ease: 'expo.out' }, '-=.45')
    .from('.pitch, .reel', { autoAlpha: 0, duration: .6 }, '-=.45')
    .add(() => smooth.start())
  if (skip) t.progress(1)
  else smooth.stop()
}

/** The hero drifts up and fades while the film grows from the corner to the full screen. */
function hero() {
  const scrub = { trigger: '.hero', start: 'top top', end: 'bottom bottom', scrub: true, invalidateOnRefresh: true }
  const edge = () => innerWidth * .0126
  gsap.timeline({ scrollTrigger: scrub, defaults: { ease: 'none' } })
    .to('.fade', { opacity: 0, y: () => -innerHeight * .14, duration: .42 }, 0)
    .to('.reel', { width: () => innerWidth - 2 * edge(), right: edge, bottom: () => Math.max(edge(), (innerHeight - (innerWidth - 2 * edge()) * 9 / 16) / 2), duration: .9, ease: 'power1.in' }, .1)
  gsap.from('.nav', { autoAlpha: 0, y: -12, duration: .35, scrollTrigger: { trigger: '.hero', start: 'top -60', toggleActions: 'play none none reverse' } })
}

function reveals() {
  gsap.utils.toArray<HTMLElement>('[data-words]').forEach((el) => {
    gsap.fromTo(el.querySelectorAll('.w'), { opacity: .18 }, {
      opacity: 1, stagger: .1, duration: .4, ease: 'none',
      scrollTrigger: { trigger: el, start: 'top 78%', end: 'bottom 48%', scrub: true },
    })
  })
  gsap.from('.huge', { opacity: 0, y: 90, ease: 'none', scrollTrigger: { trigger: '.huge', start: 'top 100%', end: 'top 70%', scrub: true } })
  gsap.from('[data-rise] span', { yPercent: 60, opacity: 0, stagger: .12, duration: .9, ease: 'expo.out', scrollTrigger: { trigger: '[data-rise]', start: 'top 80%' } })
  gsap.from('[data-foot]', { opacity: .1, stagger: .18, duration: .9, scrollTrigger: { trigger: 'footer', start: 'top 45%' } })
  gsap.fromTo('.dusk', { opacity: 0 }, { opacity: 1, ease: 'none', scrollTrigger: { trigger: '.steps', start: 'top 95%', end: 'top 55%', scrub: true } })
}

/** Three words stay put while each card passes, and only the matching word is lit. */
function steps() {
  const words = gsap.utils.toArray<HTMLElement>('.slab'), cards = gsap.utils.toArray<HTMLElement>('.steps article')
  const light = (n: number | null) => {
    words.forEach((w, i) => gsap.to(w, { opacity: n === null || n === i ? 1 : .2, duration: .5, overwrite: true }))
    gsap.to('.tag', { opacity: n === null ? 1 : .2, duration: .5, overwrite: true })
  }
  cards.forEach((card, i) => {
    ScrollTrigger.create({
      trigger: card, start: 'top 88%', end: 'bottom 12%',
      onEnter: () => light(i), onEnterBack: () => light(i),
      onLeaveBack: () => { if (i === 0) light(null) },
    })
  })
  gsap.from('.tag ellipse', { strokeDashoffset: 1, duration: 1, scrollTrigger: { trigger: '.tag', start: 'top 85%' } })
  gsap.from('.orbit svg > *', { strokeDashoffset: 1, stagger: .15, ease: 'none', scrollTrigger: { trigger: '.orbit', start: 'top 80%', end: 'center center', scrub: true } })
  gsap.fromTo('.orbit svg', { scale: .8 }, { scale: 1.15, ease: 'none', scrollTrigger: { trigger: '.orbit', start: 'top bottom', end: 'bottom top', scrub: true } })
}
