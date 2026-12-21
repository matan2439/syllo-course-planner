import Image from 'next/image'

export type BrandLogoVariant = 'mark' | 'wordmark'

const assets = {
  mark: {
    light: '/brand/syllo-mark-light.png',
    dark: '/brand/syllo-mark-dark.png',
    width: 920,
    height: 568,
    sizes: '64px',
  },
  wordmark: {
    light: '/brand/syllo-wordmark-light.png',
    dark: '/brand/syllo-wordmark-dark.png',
    width: 1210,
    height: 600,
    sizes: '(max-width: 640px) 220px, 360px',
  },
} as const

/**
 * Theme-aware Syllo mark or wordmark, cropped directly from the supplied artwork.
 *
 * Brand rule (Matan, 2026-12-21): never substitute or redesign the Syllo logo.
 * PR #185 swapped the original metallic-infinity PNG for a different flat SVG
 * to save bytes; this restores the original artwork exactly and keeps the
 * performance win by serving it through next/image, which downscales the
 * original file to display size (~11KB at w=256 instead of ~736KB for both
 * theme variants) without changing how it looks.
 */
export default function BrandLogo({
  size = 28,
  variant = 'mark',
}: {
  size?: number | string
  variant?: BrandLogoVariant
}) {
  const asset = assets[variant]
  const height = typeof size === 'number' ? `${size}px` : size

  return (
    <span
      role="img"
      aria-label="Syllo"
      data-theme-aware="true"
      className={`syllo-brand-mark syllo-brand-${variant} syllo-brand-hover`}
    >
      <Image
        src={asset.light}
        alt=""
        aria-hidden="true"
        width={asset.width}
        height={asset.height}
        sizes={asset.sizes}
        quality={90}
        style={{ width: 'auto', height }}
        className="syllo-brand-asset syllo-brand-asset-light"
      />
      <Image
        src={asset.dark}
        alt=""
        aria-hidden="true"
        width={asset.width}
        height={asset.height}
        sizes={asset.sizes}
        quality={90}
        style={{ width: 'auto', height }}
        className="syllo-brand-asset syllo-brand-asset-dark"
      />
    </span>
  )
}
