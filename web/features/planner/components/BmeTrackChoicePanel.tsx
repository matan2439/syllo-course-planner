'use client'
import { BME_TRACK_IDS, type BmeTrackId } from '../../../../shared/planner/bme-track-choice'
import type { useBmeTrackChoice } from '../hooks/use-bme-track-choice'
import { useLocale } from '../../locale/LocaleProvider'

const LABELS: Record<BmeTrackId, [string, string]> = {
  imaging_and_sensing: ['דימות וחישה', 'Imaging and sensing'],
  materials_and_tissue: ['הנדסת חומרים ורקמות', 'Materials and tissue engineering'],
  biomechanics: ['ביו-מכניקה של גוף האדם', 'Human biomechanics'],
}

export default function BmeTrackChoicePanel({ choice }: { choice: NonNullable<ReturnType<typeof useBmeTrackChoice>> }) {
  const { t } = useLocale()
  const locked = choice.phase !== 'ready'
  return <section className="my-3 rounded-lg border border-[var(--border)] p-3" aria-label={t('בחירת מסלולי התמחות', 'Choose tracks')}>
    <fieldset disabled={locked}>
      <legend className="font-semibold">{t('בחרו שני מסלולי התמחות', 'Choose two specialization tracks')}</legend>
      {BME_TRACK_IDS.map(id => <label key={id} className="block my-2">
        <input type="checkbox" checked={choice.draft.includes(id)}
          disabled={locked || (choice.draft.length === 2 && !choice.draft.includes(id))}
          onChange={() => choice.toggle(id)} /> {t(...LABELS[id])}
      </label>)}
    </fieldset>
    <p className="text-sm">{t('בחירה זו אינה אישור רישום. מסלול ביו-מכניקה דורש בירור נוסף מול הידיעון.', 'This is not registration approval. Biomechanics requires handbook clarification.')}</p>
    {choice.phase === 'error' && <p role="alert">{choice.error === 'WORKSPACE_VERSION_CONFLICT'
      ? t('הבחירה השתנתה במכשיר אחר. רעננו ובחרו שוב.', 'Choice changed on another device. Reload before confirming again.')
      : t('הבחירה לא נשמרה או לא זמינה. רעננו לפני המשך.', 'Choice not saved or unavailable. Reload before continuing.')}</p>}
    {choice.phase === 'loading' || choice.phase === 'saving'
      ? <p role="status">{t('טוען את הבחירה השמורה…', 'Loading saved choice…')}</p> : null}
    {choice.dirty && <p role="status">{t('בחירה זו טרם נשמרה.', 'This choice has not been saved.')}</p>}
    {choice.phase === 'error'
      ? <button type="button" onClick={() => void choice.reload()}>{t('רעננו בחירה', 'Reload choice')}</button>
      : <button type="button" disabled={locked || !choice.dirty || (choice.draft.length !== 0 && choice.draft.length !== 2)}
          onClick={() => void choice.save()}>{t('אשרו בחירה', 'Confirm choice')}</button>}
    {choice.phase === 'ready' && <button type="button" className="ms-3" onClick={() => void choice.reload()}>
      {t('רעננו בחירה', 'Reload choice')}</button>}
  </section>
}
