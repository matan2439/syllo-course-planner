'use client'
import { useEffect, useState } from 'react'
import type { SemesterTerm } from '../../../../shared/planner/schedule'
import type { OfficialExam, OfficialExamResponse } from '../../../../shared/planner/official-exams'
import { examWarnings, DEFAULT_EXAM_GAP_DAYS } from '../../../../shared/planner/student-schedule-tools'
import { hasTauAcademicSources } from '../../../../shared/programs'
import { fetchOfficialExamDates } from '../../../lib/planner/official-exams-client'
import { formatOfficialStartGap, officialExamStartGapMinutes, officialExamStartMinute } from '../../../lib/planner/official-exam-gaps'
import { useLocale } from '../../locale/LocaleProvider'

type Course = { courseId: string; name: string }
type Round = 'a' | 'b' | 'all'

export default function OfficialExamsPanel({ programId, term, semesterId, courses, minGapDays = DEFAULT_EXAM_GAP_DAYS,
  fetchDates = fetchOfficialExamDates }: {
  programId: string; term: SemesterTerm; semesterId: string; courses: readonly Course[];
  minGapDays?: number; fetchDates?: typeof fetchOfficialExamDates;
}) {
  const {t, locale} = useLocale()
  const supported = hasTauAcademicSources(programId)
  const ids = [...new Set(courses.map(c=>c.courseId).filter(id=>/^\d{4}-\d{4}$/.test(id)))].sort()
  const key = [programId, term.year,term.semester,semesterId,ids.join(',')].join('|')
  const [result,setResult] = useState<{ key: string; data: OfficialExamResponse | null; error: boolean } | null>(null)
  const [refresh,setRefresh] = useState(0)
  const [round,setRound] = useState<Round>('a')
  const [showMissing,setShowMissing] = useState(false)
  useEffect(()=>{
    let active = true
    setResult(null)
    if (supported && ids.length) {
      fetchDates(programId,term,ids).then(data=>{if(active)setResult({key,data,error:false})},
        ()=>{if(active)setResult({key,data:null,error:true})})
    }
    return ()=>{active=false}
    // The key explicitly captures the course set, semester and academic year.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[key,supported,refresh,fetchDates])
  const current = result?.key===key?result:null
  const data = current?.data
  const name = (id: string)=> courses.find(c=>c.courseId===id)?.name ?? id
  const examId = (e: OfficialExam) => [e.courseId,e.kind,e.date,e.start ?? '',e.groupIds.join(',')].join(':')
  const exams = (data?.courses.flatMap(c=>c.exams)??[]).filter(e=>round==='all'||e.kind===round)
    .sort((a,b)=>(a.date+(a.start??'')).localeCompare(b.date+(b.start??'')))
  const warningRows = exams.map(e=>({ id:examId(e),courseId:e.courseId,semesterId,date:e.date,exam:e,startMinute:officialExamStartMinute(e) }))
  const byExamId = new Map(warningRows.map(row=>[row.id,row]))
  const warnings = examWarnings(warningRows,semesterId,minGapDays)
  const flagged = new Set(warnings.flatMap(w=>[w.firstId,w.secondId]))
  const missing = data?.courses.filter(c=>c.status!=='published')??[]
  const [month,setMonth] = useState<string|null>(null)
  const months = [...new Set(exams.map(e=>e.date.slice(0,7)))]
  const activeMonth = month && months.includes(month)?month:months[0]
  const dateLabel = (date:string)=>new Date(date+'T00:00:00Z').toLocaleDateString(locale==='he'?'he-IL':'en-GB',{weekday:'short',day:'numeric',month:'numeric',year:'numeric',timeZone:'UTC'})
  const roundLabel = (kind: OfficialExam['kind'])=>kind==='a'?t('מועד א׳','Sitting A'):kind==='b'?t('מועד ב׳','Sitting B'):t('מועד אחר','Other sitting')
  const warningCourseLabel = (exam: OfficialExam) => {
    const courseName = name(exam.courseId)
    if (exams.filter(e=>e.courseId===exam.courseId).length<=1) return courseName
    return `${courseName} (${roundLabel(exam.kind)}, ${t('קבוצות','Groups')} ${exam.groupIds.join(', ')}, ${dateLabel(exam.date)} ${exam.start??t('שעה לא ידועה','Time unknown')})`
  }
  if (!courses.length) return null
  if (!supported) return <p role="status">{t('אין מקור מאומת למועדי בחינות בתוכנית זו.', 'No verified exam source is available for this program.')}</p>
  return <section className="my-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3" aria-label={t('לוח בחינות רשמי','Official exam calendar')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-sm font-bold">{t('לוח בחינות לסמסטר','Semester exam calendar')}</h3>
        <p className="text-xs text-[var(--text-muted)]">{term.year}/{term.year+1} · {term.semester===1?t('סמסטר א׳','Semester A'):t('סמסטר ב׳','Semester B')} · {t('מקור: אוניברסיטת תל אביב','Source: Tel Aviv University')}</p></div>
      <button type="button" className="rounded-lg border px-3 py-2 text-xs" onClick={()=>setRefresh(n=>n+1)}>{t('רענון מועדים','Refresh dates')}</button>
    </div>
    {!current && ids.length>0 && <p role="status" className="mt-3 text-xs">{t('בודק מועדים רשמיים לקורסים…','Checking official course exam dates…')}</p>}
    {current?.error && <p role="status" className="mt-3 text-xs">{t('לא ניתן לטעון כרגע את המועדים הרשמיים. אפשר לנסות שוב.','Official dates could not be loaded. Try again.')}</p>}
    {data && <>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('סינון מועדי בחינה','Select exam sitting')}>
        {(['a','b','all'] as const).map(r=><button key={r} type="button" aria-pressed={round===r} className="rounded-md border px-3 py-2 text-xs aria-pressed:bg-[var(--purple)]/15" onClick={()=>setRound(r)}>{r==='all'?t('כל המועדים','All sittings'):roundLabel(r)}</button>)}
      </div>
      <p className="mt-2 text-xs text-[var(--text-muted)]">{t('מועדים חלופיים וקבוצות שונות אינם התחייבות להירשם; בדקו את הקבוצה שלכם. שעות סיום אינן מפורסמות במקור.','Group and alternative sittings are not confirmed enrolments; verify your group. End times are not published by the source.')}</p>
      {exams.length===0 && <p role="status" className="mt-3 text-xs">{t('טרם נמצאו מועדים במועד שנבחר.','No published dates found for this sitting.')}</p>}
      {exams.length>0 && <ul className="mt-3 space-y-1.5">{exams.map(e=><li key={examId(e)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-xs" data-flagged={flagged.has(examId(e))||undefined}>
        <div><span className="font-semibold">{name(e.courseId)}</span> · <bdi>{e.courseId}</bdi><p>{roundLabel(e.kind)} · {t('קבוצות','Groups')} {e.groupIds.join(', ')}</p></div>
        <div><bdi className="font-semibold">{dateLabel(e.date)} {e.start??t('שעה לא ידועה','Time unknown')}</bdi> · <a href={e.sourceUrls[0]} target="_blank" rel="noreferrer noopener" className="underline">{t('מקור','Source')}</a></div>
      </li>)}</ul>}
      {warnings.map(w=>{
        const first = byExamId.get(w.firstId)!
        const second = byExamId.get(w.secondId)!
        const studyGap = w.kind==='same_day' ? t('באותו יום','Same day')
          : w.days===1 ? t('יום אחד בין התאריכים','1 day between dates')
          : t(`${w.days} ימים בין התאריכים`,`${w.days} days between dates`)
        const exactGap = formatOfficialStartGap(officialExamStartGapMinutes(first.startMinute,second.startMinute),locale)
        return <p key={w.firstId+'|'+w.secondId} role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-300">
          <span aria-hidden="true">⚠ </span><bdi>{warningCourseLabel(first.exam)}</bdi> / <bdi>{warningCourseLabel(second.exam)}</bdi>: {studyGap}
          <span className="block text-[var(--text-muted)]">{exactGap}</span>
        </p>
      })}
      {months.length>0 && <div className="mt-3">
        <div className="flex flex-wrap gap-1">{months.map(m=><button key={m} type="button" className="rounded-md border px-2 py-1 text-xs" aria-pressed={m===activeMonth} onClick={()=>setMonth(m)}>{new Date(m+'-01T00:00:00Z').toLocaleDateString(locale==='he'?'he-IL':'en-GB',{month:'long',year:'numeric',timeZone:'UTC'})}</button>)}</div>
        {activeMonth && <div className="mt-2 grid grid-cols-7 gap-px rounded-md border bg-[var(--border)]" role="grid" aria-label={t('תצוגת בחינות חודשית','Monthly exam calendar')}>
          {(locale==='he'?['א','ב','ג','ד','ה','ו','ש']:['Sun','Mon','Tue','Wed','Thu','Fri','Sat']).map(d=><div key={d} role="columnheader" className="bg-[var(--surface)] p-1 text-center text-xs">{d}</div>)}
          {Array.from({length:new Date(activeMonth+'-01T00:00:00Z').getUTCDay()},(_,i)=><div key={'empty'+i} className="bg-[var(--surface)]"/>)}
          {Array.from({length:new Date(Date.UTC(+activeMonth.slice(0,4),+activeMonth.slice(5),0)).getUTCDate()},(_,i)=>i+1).map(day=>{
            const date=activeMonth+'-'+String(day).padStart(2,'0')
            const today=exams.filter(e=>e.date===date)
            return <div role="gridcell" key={date} className="min-h-10 min-w-0 bg-[var(--surface)] p-1 text-[10px]" aria-label={date}><span>{day}</span>{today.map(e=><div key={examId(e)} title={name(e.courseId)} className={`mt-0.5 truncate rounded px-0.5 ${flagged.has(examId(e))?'bg-amber-500/20':'bg-[var(--purple)]/15'}`}>{name(e.courseId)}</div>)}</div>
          })}
        </div>}
      </div>}
      {missing.length>0 && <div className="mt-3 text-xs"><button type="button" className="underline" aria-expanded={showMissing} onClick={()=>setShowMissing(v=>!v)}>{t(`${missing.length} קורסים עם מידע חסר או טרם פורסם`,`${missing.length} courses with missing or unpublished dates`)}</button>
        {showMissing && <ul>{missing.map(c=><li key={c.courseId}>{name(c.courseId)} · <a href={c.sourceUrl} target="_blank" rel="noreferrer noopener" className="underline">{t('בדיקה באתר TAU','Check TAU')}</a></li>)}</ul>}</div>}
      <p className="mt-2 text-[10px] text-[var(--text-muted)]">{t('נבדק ב־','Checked ')} <bdi>{new Date(data.checkedAt).toLocaleString(locale==='he'?'he-IL':'en-GB',{timeZone:'Asia/Jerusalem'})}</bdi></p>
    </>}
  </section>
}
