'use client'

import BrandLogo from './BrandLogo'
import LandingCtas from './LandingCtas'
import { useLocale } from '../../locale/LocaleProvider'

/** Keep the first visit focused; detailed product and legal information lives on linked pages. */
export default function LandingHero() {
  const { t } = useLocale()
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center">
      <div className="rise">
        <BrandLogo variant="wordmark" size="clamp(7rem, 18vw, 11rem)" />
      </div>
      <h1 className="rise rise-1 mt-6 max-w-lg text-balance text-3xl font-bold leading-tight tracking-tight sm:text-4xl">
        {t('תכנון לימודים, פשוט יותר.', 'Simpler academic planning.')}
      </h1>
      <p className="rise rise-1 mt-3 max-w-md text-balance text-base leading-relaxed text-[var(--text-muted)] sm:text-lg">
        {t('בחרו קורסים, בדקו את דרישות התואר ובנו תוכנית לימודים בעזרת AI.', 'Choose courses, check degree requirements and build your study plan with AI.')}
      </p>
      <div className="rise rise-2 mt-8 flex flex-col items-center gap-1.5 sm:mt-10">
        <LandingCtas />
      </div>
    </div>
  )
}
