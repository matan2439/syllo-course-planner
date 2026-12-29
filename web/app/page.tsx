import BrandLogo from '../features/shell/components/BrandLogo'
import ShaderGradientBackground from '../features/shell/components/ShaderGradientBackground'
import LandingHero from '../features/shell/components/LandingHero'
import ThemeToggle from '../features/shell/components/ThemeToggle'
import LanguageSwitcher from '../features/locale/LanguageSwitcher'
import PublicSiteFooter from '../features/shell/components/PublicSiteFooter'

export default function Home() {
  return (
    <>
      <ShaderGradientBackground />

      <div className="flex min-h-screen min-h-[100svh] flex-col">
        <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-4 sm:px-10 sm:py-6">
          <BrandLogo size={28} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </header>

        <main className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center sm:py-16">
          <LandingHero />
        </main>

        <PublicSiteFooter compact />
      </div>
    </>
  )
}
