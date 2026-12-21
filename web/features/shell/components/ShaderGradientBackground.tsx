'use client'

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'

/**
 * Syllo animated gradient background.
 *
 * Two layers, one box:
 *  - The `.syllo-bg` CSS gradient (globals.css) is ALWAYS rendered. It is the
 *    instant first paint, the prefers-reduced-motion freeze, the WebGL-absent
 *    fallback, and the lightweight background. `.syllo-bg` is also the fixed, viewport-exact, clipped
 *    box that prevents phantom scroll (see shader_background_viewport_safety).
 *  - The real WebGL ShaderGradient (ShaderScene) mounts INSIDE that clip box,
 *    above the CSS layer, only when appropriate.
 *
 * Canonical ShaderGradient editor config lives in ShaderScene.tsx.
 *
 * `lightweight` (set by ProductShell via preferLightweightBackground) skips WebGL
 * entirely and shows only the CSS gradient, for routes whose content covers the
 * background anyway. Phones/coarse pointers keep the animated shader at a
 * reduced pixel density; only data-saver, very low memory, or
 * prefers-reduced-motion devices stay CSS-only.
 */

// Client-only: three.js / @react-three/fiber need window + a WebGL context, so
// this must never render on the server.
const ShaderScene = dynamic(() => import('./ShaderScene'), { ssr: false })

function useEffectiveTheme(): 'dark' | 'light' {
  const [theme, setTheme] = useState<'dark' | 'light'>('light')
  useEffect(() => {
    // Resolve the shell theme the same way layout/the root layout does:
    // explicit data-theme (seeded from tau_theme) → tau_theme → OS preference.
    const read = (): 'dark' | 'light' => {
      const attr = document.documentElement.dataset.theme
      if (attr === 'dark' || attr === 'light') return attr
      try {
        const stored = localStorage.getItem('tau_theme')
        if (stored === 'dark' || stored === 'light') return stored
      } catch {
        /* ignore */
      }
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
    setTheme(read())
    // Re-read when the in-app toggle flips data-theme, or the OS theme changes.
    const observer = new MutationObserver(() => setTheme(read()))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onMq = () => setTheme(read())
    mq.addEventListener('change', onMq)
    return () => {
      observer.disconnect()
      mq.removeEventListener('change', onMq)
    }
  }, [])
  return theme
}

export default function ShaderGradientBackground({
  lightweight = false,
}: {
  /** Skip WebGL and render only the CSS gradient (e.g. behind /planner). */
  lightweight?: boolean
}) {
  const [mounted, setMounted] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)
  const [constrainedDevice, setConstrainedDevice] = useState(false)
  const [compactDevice, setCompactDevice] = useState(false)
  const [pageVisible, setPageVisible] = useState(true)
  useEffect(() => {
    // Defer the three.js chunk + shader compile until the browser is idle so
    // the animated background never competes with first paint / hydration.
    // The CSS gradient (same palette) is the first paint in the meantime.
    let idleId: number | undefined
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    if ('requestIdleCallback' in window) {
      idleId = window.requestIdleCallback(() => setMounted(true), { timeout: 1200 })
    } else {
      timeoutId = setTimeout(() => setMounted(true), 350)
    }
    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const compactMq = window.matchMedia('(max-width: 1023px), (pointer: coarse)')
    const read = () => {
      setReducedMotion(motionMq.matches)
      setCompactDevice(compactMq.matches)
      // The animated background is brand identity: phones get it too, at a
      // reduced render resolution (see pixelDensity below). Only devices
      // that explicitly ask to save data, or have very little memory, stay
      // on the CSS gradient alone.
      const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number }
      setConstrainedDevice(
        nav.connection?.saveData === true
        || (nav.deviceMemory !== undefined && nav.deviceMemory <= 2),
      )
    }
    read()
    motionMq.addEventListener('change', read)
    compactMq.addEventListener('change', read)
    const onVisibility = () => setPageVisible(!document.hidden)
    onVisibility()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      if (idleId !== undefined) window.cancelIdleCallback(idleId)
      if (timeoutId !== undefined) clearTimeout(timeoutId)
      motionMq.removeEventListener('change', read)
      compactMq.removeEventListener('change', read)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])
  const theme = useEffectiveTheme()

  const showShader = mounted && !lightweight && !reducedMotion && !constrainedDevice

  return (
    <div aria-hidden className="syllo-bg">
      {showShader && <ShaderScene theme={theme} pixelDensity={compactDevice ? 0.6 : 1} animate={pageVisible} />}
    </div>
  )
}
