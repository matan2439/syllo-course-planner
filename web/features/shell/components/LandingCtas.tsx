'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { programQuery, resolveProgram } from '../../../lib/programs'
import { LAST_PROGRAM_KEY } from '../last-program'
import { useAuth } from '../../auth/AuthProvider'
import { useLocale } from '../../locale/LocaleProvider'

const PRIMARY = 'btn btn-primary btn-lg shadow-[var(--shadow-premium)] transition-transform duration-200 hover:-translate-y-0.5'
const SECONDARY = 'btn btn-ghost'

/** Landing calls to action. A returning student (a remembered program) goes straight back to their plan. */
export default function LandingCtas() {
  const { t } = useLocale()
  const [remembered, setRemembered] = useState<string | null>(null)
  const [rememberedUnavailable, setRememberedUnavailable] = useState(false)
  const accountProgramId = useAuth().profile?.program_id ?? null
  useEffect(() => {
    try {
      // Signed in: the account's program (any device) wins over this device's memory.
      const id = accountProgramId ?? localStorage.getItem(LAST_PROGRAM_KEY)
      const program = id ? resolveProgram(id) : null
      // A remembered program with no shipped board would 404 in /planner;
      // send the student to the picker, where it is marked unavailable.
      if (program?.available) setRemembered(program.id)
      else if (program) setRememberedUnavailable(true)
    } catch { /* storage unavailable: behave as a first visit */ }
  }, [accountProgramId])

  if (rememberedUnavailable) {
    return (
      <>
        <Link href="/programs" className={PRIMARY}>{t('בחירת תוכנית', 'Choose a program')}</Link>
        <span className={SECONDARY}>{t('התוכנית הקודמת שלך אינה זמינה כרגע', 'Your previous program is not currently available')}</span>
      </>
    )
  }
  if (remembered) {
    return (
      <>
        <Link href={`/planner${programQuery(remembered)}`} className={PRIMARY}>{t('המשך לתוכנית שלי', 'Continue my plan')}</Link>
        <Link href="/programs" className={SECONDARY}>{t('בחירת תוכנית אחרת', 'Choose another program')}</Link>
      </>
    )
  }
  return (
    <>
      <Link href="/universities" className={PRIMARY}>{t('התחילו לתכנן', 'Start planning')}</Link>
      <Link href="/planner" className={SECONDARY}>{t('המשך לתוכנית שלי', 'Continue my plan')}</Link>
    </>
  )
}
