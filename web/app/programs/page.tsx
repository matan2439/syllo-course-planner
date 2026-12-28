import Link from 'next/link'
import {
  listProgramFamilies,
  programQuery,
  resolveProgram,
  type ProgramFamilyVM,
} from '../../lib/programs'
import ProductShell from '../../features/shell/components/ProductShell'
import { Badge, Card } from '../../components/ui'
import { resolveUniversity, UNIVERSITIES } from '../../lib/universities'

export const metadata = { title: 'בחירת תוכנית — Syllo' }

function ProgramFamilyCard({
  family,
  currentId,
  index,
}: {
  family: ProgramFamilyVM
  currentId: string | null
  index: number
}) {
  const isCurrent =
    family.defaultProgram.id === currentId ||
    family.archivePrograms.some((p) => p.id === currentId)
  const { available, status } = family.defaultProgram
  // Some registry entries repeat the name as the description; show it once.
  const description = family.description === family.name ? null : family.description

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
            {family.name}
          </h2>
          {family.track && (
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {family.track}
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          {isCurrent && <Badge variant="success">תוכנית נוכחית</Badge>}
          {status === 'draft' && <Badge variant="warn">בפיתוח · בקרוב</Badge>}
          {!available && <Badge variant="warn">לא זמינה כרגע</Badge>}
          <Badge>{family.defaultProgram.year}</Badge>
        </div>
      </div>
      {description && (
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
          {description}
        </p>
      )}
      {status === 'draft' && available && (
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
          התוכנית פתוחה לתכנון, אך חלק מכללי התואר עדיין אינם נבדקים
          אוטומטית — יש לאמת את העמידה בדרישות מול הידיעון.
        </p>
      )}
      {available ? (
        <p className="mt-3 text-sm font-medium text-[var(--purple)]">
          המשך לתכנון ←
        </p>
      ) : (
        <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
          הנתונים של תוכנית זו עדיין אינם זמינים ב-Syllo, ולכן אי אפשר לפתוח
          אותה לתכנון כרגע.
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
                גרסה קודמת · {p.year}
              </Link>
            ) : (
              <span key={p.id} className="text-xs text-[var(--text-muted)]">
                גרסה קודמת · {p.year} — לא זמינה כרגע
              </span>
            ),
          )}
        </div>
      )}
    </div>
  )
}

// Native program picker: each available card opens the full planner for that
// program. Programs without a shipped board stay visible, marked
// unavailable, instead of silently disappearing or linking to a 404.
// Families and versions come from lib/programs.ts.
export default async function ProgramsPage({
  searchParams,
}: {
  searchParams: Promise<{ program?: string; university?: string }>
}) {
  const { program: programParam, university: universityParam } = await searchParams
  const selectedProgram = programParam ? resolveProgram(programParam) : null
  // A stale namespaced program link may refer to a program that is no longer
  // visible. Keep the explicit institution boundary instead of silently showing TAU.
  const programInstitution = selectedProgram?.institution
    ?? (programParam?.includes(':') ? programParam.split(':', 1)[0] : undefined)
  const university = resolveUniversity(universityParam ?? programInstitution)
  if (!university) return (
    <ProductShell title="בחירת תוכנית" width="narrow">
      <p role="status">מוסד הלימודים שנבחר אינו זמין.</p>
      <Link href="/universities">בחירת מוסד לימודים</Link>
    </ProductShell>
  )
  const families = listProgramFamilies(university.id)
  // "תוכנית נוכחית" only when the visitor actually arrived with a program;
  // a fresh visitor has no current program, and an unknown id must not
  // silently badge the default program.
  const currentId =
    programParam &&
    families.some(
      (f) =>
        f.defaultProgram.id === programParam ||
        f.archivePrograms.some((p) => p.id === programParam),
    )
      ? programParam
      : null

  return (
    <ProductShell
      title="בחירת תוכנית"
      subtitle="איזו תוכנית מתכננים?"
      width="narrow"
    >
      <div className="mb-4 flex items-center gap-2 text-sm">
        {/* eslint-disable-next-line @next/next/no-img-element -- a static brand tile */}
        {university.logo && <img src={university.logo} alt="" width={28} height={28} className="h-7 w-7" />}
        <span className="font-semibold">{university.nameHe}</span>
        {UNIVERSITIES.length > 1 && (
          <Link href="/universities" className="text-xs text-[var(--text-muted)] underline hover:text-[var(--purple)]">שינוי</Link>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {families.length === 0 && <p role="status">עדיין אין תוכניות זמינות במוסד הזה.</p>}
        {families.map((f, i) => (
          <ProgramFamilyCard
            key={f.id}
            family={f}
            currentId={currentId}
            index={i}
          />
        ))}
      </div>
    </ProductShell>
  )
}
