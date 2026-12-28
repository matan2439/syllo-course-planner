'use client'

import Link from 'next/link'
import { programQuery, type ProgramFamilyVM } from '../../lib/programs'
import ProductShell from '../../features/shell/components/ProductShell'
import { Badge, Card } from '../../components/ui'
import { UNIVERSITIES, type UniversityVM } from '../../lib/universities'
import { useLocale } from '../../features/locale/LocaleProvider'

function ProgramFamilyCard({
  family,
  currentId,
  index,
}: {
  family: ProgramFamilyVM
  currentId: string | null
  index: number
}) {
  const { t, locale } = useLocale()
  const isCurrent =
    family.defaultProgram.id === currentId ||
    family.archivePrograms.some((p) => p.id === currentId)
  const { available, status } = family.defaultProgram
  // Some registry entries repeat the name as the description; show it once.
  // The registry has no English description, so English mode omits it rather
  // than mixing Hebrew prose into an English page.
  const description =
    locale === 'en' || family.description === family.name ? null : family.description

  const card = (
    <Card
      className={`px-5 py-5 ${
        available
          ? 'transition-[transform,box-shadow,border-color] duration-150 ease-out group-hover:-translate-y-0.5 group-hover:border-purple-500/40 group-hover:shadow-[var(--shadow-premium)]'
          : 'opacity-75'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold tracking-tight">
            {locale === 'en' ? family.nameEn : family.name}
          </h2>
          {family.track && locale !== 'en' && (
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {family.track}
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          {isCurrent && <Badge variant="success">{t('תוכנית נוכחית', 'Current program')}</Badge>}
          {status === 'draft' && <Badge variant="warn">{t('בפיתוח · בקרוב', 'In development · coming soon')}</Badge>}
          {!available && <Badge variant="warn">{t('לא זמינה כרגע', 'Not available yet')}</Badge>}
          <Badge>{locale === 'en' ? family.defaultProgram.yearEn : family.defaultProgram.year}</Badge>
        </div>
      </div>
      {description && (
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
          {description}
        </p>
      )}
      {status === 'draft' && available && (
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
          {t(
            'התוכנית פתוחה לתכנון, אך חלק מכללי התואר עדיין אינם נבדקים אוטומטית — יש לאמת את העמידה בדרישות מול הידיעון.',
            'This program is open for planning, but some degree rules are not checked automatically yet — verify requirements against the official catalog.',
          )}
        </p>
      )}
      {available ? (
        <p className="mt-3 text-sm font-medium text-[var(--purple)]">
          {t('המשך לתכנון ←', 'Continue to planning →')}
        </p>
      ) : (
        <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
          {t(
            'הנתונים של תוכנית זו עדיין אינם זמינים ב-Syllo, ולכן אי אפשר לפתוח אותה לתכנון כרגע.',
            'Data for this program is not available in Syllo yet, so it cannot be opened for planning right now.',
          )}
        </p>
      )}
    </Card>
  )

  return (
    <div className={`rise ${index > 0 ? `rise-${Math.min(index, 3)}` : ''}`}>
      {available ? (
        <Link
          href={`/planner${programQuery(family.defaultProgram.id)}`}
          className="group block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)]"
        >
          {card}
        </Link>
      ) : (
        card
      )}

      {family.archivePrograms.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2 px-1">
          {family.archivePrograms.map((p) =>
            p.available ? (
              <Link
                key={p.id}
                href={`/planner${programQuery(p.id)}`}
                className="text-xs text-[var(--text-muted)] transition-colors duration-150 hover:text-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
              >
                {t(`גרסה קודמת · ${p.year}`, `Previous version · ${p.yearEn}`)}
              </Link>
            ) : (
              <span key={p.id} className="text-xs text-[var(--text-muted)]">
                {t(`גרסה קודמת · ${p.year} — לא זמינה כרגע`, `Previous version · ${p.yearEn} — not available yet`)}
              </span>
            ),
          )}
        </div>
      )}
    </div>
  )
}

export default function ProgramsClient({
  university,
  families,
  currentId,
}: {
  university: UniversityVM | null
  families: ProgramFamilyVM[]
  currentId: string | null
}) {
  const { t, locale } = useLocale()
  if (!university) return (
    <ProductShell title={t('בחירת תוכנית', 'Choose a program')} width="narrow">
      <p role="status">{t('מוסד הלימודים שנבחר אינו זמין.', 'The selected institution is not available.')}</p>
      <Link href="/universities">{t('בחירת מוסד לימודים', 'Choose an institution')}</Link>
    </ProductShell>
  )
  return (
    <ProductShell
      title={t('בחירת תוכנית', 'Choose a program')}
      subtitle={t('איזו תוכנית מתכננים?', 'Which program are you planning?')}
      width="narrow"
    >
      <div className="mb-4 flex items-center gap-2 text-sm">
        {/* eslint-disable-next-line @next/next/no-img-element -- a static brand tile */}
        {university.logo && <img src={university.logo} alt="" width={28} height={28} className="h-7 w-7" />}
        <span className="font-semibold">{locale === 'en' ? university.nameEn : university.nameHe}</span>
        {UNIVERSITIES.length > 1 && (
          <Link href="/universities" className="text-xs text-[var(--text-muted)] underline hover:text-[var(--purple)]">{t('שינוי', 'Change')}</Link>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {families.length === 0 && <p role="status">{t('עדיין אין תוכניות זמינות במוסד הזה.', 'No programs are available at this institution yet.')}</p>}
        {families.map((f, i) => (
          <ProgramFamilyCard
            key={f.id}
            family={f}
            currentId={currentId}
            index={i}
          />
        ))}
      </div>
      <p className="mt-6 text-sm leading-relaxed text-[var(--text-muted)]">
        {t(
          'האוניברסיטה או התואר שלכם לא כאן? ',
          'Your university or degree is not here? ',
        )}
        <Link
          href="/waitlist"
          className="font-medium text-[var(--purple)] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
        >
          {t('הרשמה מוקדמת — נעדכן כשהתואר ייפתח', 'Join the waitlist — we will update you when it opens')}
        </Link>
      </p>
    </ProductShell>
  )
}
