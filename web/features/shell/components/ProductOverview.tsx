'use client'

import Link from 'next/link'
import { PUBLIC_SITE } from '../../../lib/public-site'
import { useLocale } from '../../locale/LocaleProvider'

const LINK_STYLE = 'text-[var(--purple)] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)]'

export default function ProductOverview() {
  const { t, locale, dir } = useLocale()
  return (
    <div className="mx-auto max-w-2xl space-y-10">
      <section lang={locale} dir={dir} aria-labelledby="digital-product-heading" className="max-w-2xl space-y-4 text-sm leading-relaxed">
        <h2 id="digital-product-heading" className="text-2xl font-bold sm:text-3xl">{t('תוכנית התואר שלכם, מסודרת בדפדפן.', 'Your degree plan, organized in your browser.')}</h2>
        <p className="text-base">{t('Syllo הוא כלי תוכנה לתכנון קורסים וסמסטרים באוניברסיטת תל אביב. בחרו תואר נתמך והשתמשו במאגר הקורסים, לוח הסמסטרים, דרישות התואר ועוזר ה־AI.', 'Syllo is a digital software product for students planning courses and semesters at Tel Aviv University. Open the web app, choose a supported degree program, and work with your course repository, semester board, degree requirements, and AI assistant.')}</p>
        <p className="text-[var(--text-muted)]">{t('הממשק בעיקר בעברית. Syllo מופעל באופן עצמאי על ידי ', 'The interface is primarily in Hebrew. Syllo is independently operated by ')}{PUBLIC_SITE.operatorName}{t(', עוסק יחיד בישראל, וללא זיקה רשמית לאוניברסיטה.', ', a sole trader in Israel, and has no official affiliation with the university.')}</p>
        <div className="flex flex-wrap gap-4 pt-2">
          <Link href="/universities" className="rounded-full bg-[var(--purple-strong)] px-6 py-3 font-semibold text-white hover:bg-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)]">{t('פתיחת התוכנה', 'Open the software')}</Link>
          <Link href="/pricing" className={`${LINK_STYLE} self-center`}>{t('חבילות ומחירים מוצעים', 'View proposed packages and pricing')}</Link>
        </div>
      </section>

      <section lang={locale} dir={dir} aria-labelledby="workspace-heading" className="space-y-4">
        <h2 id="workspace-heading" className="text-lg font-bold">{t('מה יש ב־Syllo', 'What you use inside Syllo')}</h2>
        <dl className="grid gap-x-8 gap-y-6 border-y border-[var(--border)] py-6 sm:grid-cols-2">
          <div className="space-y-2">
            <dt className="font-bold">{t('לוח סמסטרים', 'Semester planning board')}</dt>
            <dd className="max-w-sm text-sm leading-relaxed text-[var(--text-muted)]">{t('ארגנו קורסים לפי סמסטר ובדקו את העומס המתוכנן.', 'Organize selected courses by semester and review your planned study load.')}</dd>
          </div>
          <div className="space-y-2">
            <dt className="font-bold">{t('מאגר קורסים', 'Course repository')}</dt>
            <dd className="max-w-sm text-sm leading-relaxed text-[var(--text-muted)]">{t('עיינו בקורסים של תארים נתמכים ובפרטיהם תוך כדי התכנון.', 'Browse courses for supported programs and inspect course details while building your plan.')}</dd>
          </div>
          <div className="space-y-2">
            <dt className="font-bold">{t('דרישות התואר', 'Degree requirements')}</dt>
            <dd className="max-w-sm text-sm leading-relaxed text-[var(--text-muted)]">{t('בדקו את הדרישות וההתקדמות לפי נתוני התוכנית הזמינים.', 'Review requirements and progress using the program data available in Syllo.')}</dd>
          </div>
          <div className="space-y-2">
            <dt className="font-bold">{t('עוזר תכנון AI', 'AI planning assistant')}</dt>
            <dd className="max-w-sm text-sm leading-relaxed text-[var(--text-muted)]">{t('שאלו שאלות, הגדירו העדפות ובדקו הצעות לפני החלתן.', 'Ask planning questions, describe preferences, and review suggested changes before applying a proposal.')}</dd>
          </div>
        </dl>
      </section>

      <section lang={locale} dir={dir} aria-labelledby="workflow-heading" className="max-w-2xl space-y-4 text-sm leading-relaxed">
        <h2 id="workflow-heading" className="text-lg font-bold">{t('איך משתמשים', 'How it works')}</h2>
        <ol className="list-decimal space-y-3 ps-5">
          <li>{t('בחרו תואר מתוך ', 'Choose a degree program from the ')}<Link href="/programs" className={LINK_STYLE}>{t('בוחר התוכניות', 'program picker')}</Link>{t('. כל תואר נתמך פותח מרחב תכנון משלו.', '. Each supported program opens its planning workspace.')}</li>
          <li>{t('עיינו במאגר הקורסים, סדרו את הלוח ובדקו את הדרישות הזמינות.', 'Browse the course repository, arrange your semester board, and check the available requirements.')}</li>
          <li>{t('השתמשו בעוזר לבירור שאלות והצעות. בדקו את התוצאה ובחרו אם להחיל שינויים. שימוש ב־AI עשוי לדרוש התחברות ויתרה זמינה.', 'Use the assistant to explore a question or proposed plan. Review its output and choose whether to apply changes. AI features may require sign-in and an available usage balance.')}</li>
        </ol>
        <p className="text-[var(--text-muted)]">{t('תשובות AI עשויות להיות חלקיות או שגויות. בדקו זמינות קורסים ודרישות תואר במקורות הרשמיים לפני החלטות אקדמיות.', 'AI responses can be incomplete or incorrect. Verify course availability and degree requirements with official university sources before making academic decisions.')}</p>
      </section>

      <section lang={locale} dir={dir} aria-labelledby="purchase-heading" className="max-w-2xl space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-sm leading-relaxed">
        <h2 id="purchase-heading" className="text-lg font-bold">{t('השירות המתוכנן בתשלום', 'The planned paid product')}</h2>
        <p>{t('מתוכננות חבילות חד־פעמיות של 10, 15 או 20 תשובות AI בתוך Syllo. כל שימוש מספק תשובה או הצעת תוכנית דיגיטלית ביישום. יתרת השימוש נשמרת בחשבון.', 'We plan to offer one-time packages of 10, 15, or 20 AI responses for use within Syllo. Each use delivers a course-planning answer or study-plan proposal digitally in the application. Syllo tracks the remaining usage balance in your account.')}</p>
        <p className="text-[var(--text-muted)]">{t('חבילות בתשלום עדיין אינן זמינות. המחירים ב', 'Paid packages are not available for purchase yet. The amounts on the ')}<Link href="/pricing" className={LINK_STYLE}>{t('עמוד המחירים', 'pricing page')}</Link>{t(' הם הערכות הממתינות לאישור סופי. שימוש אחד הוא תשובת AI אחת שנמסרה; בשיחה מרובת תשובות נצרכים מספר שימושים.', ' are estimates awaiting final approval. One use means one delivered AI response; a multi-response conversation consumes multiple uses.')}</p>
        <nav aria-label={t('תנאי המוצר ותמיכה', 'Product terms and support')} className="flex flex-wrap gap-x-5 gap-y-3">
          <Link href="/terms" className={LINK_STYLE}>{t('תנאי שימוש', 'Terms & Conditions')}</Link>
          <Link href="/privacy" className={LINK_STYLE}>{t('מדיניות פרטיות', 'Privacy Policy')}</Link>
          <Link href="/refund-policy" className={LINK_STYLE}>{t('מדיניות החזרים', 'Refund Policy')}</Link>
          <Link href="/contact" className={LINK_STYLE}>{t('תמיכה', 'Customer support')}</Link>
        </nav>
      </section>


    </div>
  )
}
