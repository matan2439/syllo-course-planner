import { redirect } from 'next/navigation'
import ProductShell from '../../features/shell/components/ProductShell'
import UniversityPicker from '../../features/shell/components/UniversityPicker'
import { UNIVERSITIES } from '../../lib/universities'

export const metadata = { title: 'בחירת מוסד לימודים — Syllo' }

export default function UniversitiesPage() {
  // With a single supported university there is no choice to make: skip
  // straight to its programs instead of asking for a redundant click.
  const [onlyUniversity] = UNIVERSITIES
  if (UNIVERSITIES.length === 1 && onlyUniversity) {
    redirect(`/programs?university=${onlyUniversity.id}`)
  }
  return (
    <ProductShell title="בחירת מוסד לימודים" titleEn="Choose an institution" subtitle="באיזו אוניברסיטה אתם לומדים?" subtitleEn="Where do you study?" width="narrow">
      <UniversityPicker universities={UNIVERSITIES} />
    </ProductShell>
  )
}
