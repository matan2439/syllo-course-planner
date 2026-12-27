import Link from 'next/link'
import ProductShell from '../../features/shell/components/ProductShell'
import PricingPurchasePanel from '../../features/billing/PricingPurchasePanel'

export const metadata = { title: 'חבילות ומחירים — Syllo' }

export default function PricingPage() {
  return (
    <ProductShell title="חבילות לשיחות עם עוזר הלימודים" subtitle="תכנון לימודים, בחינת אפשרויות ועדכון התוכנית שלכם" width="narrow">
      <div className="space-y-9">
        <section lang="en" dir="ltr" aria-labelledby="software-packages-heading" className="max-w-2xl space-y-3 text-sm leading-relaxed">
          <h2 id="software-packages-heading" className="text-lg font-bold">AI-use packages for Syllo academic planning software</h2>
          <p>Syllo is a browser-based digital product. The approved launch packages below cover 10, 15, or 20 AI responses delivered in the Syllo app: course-planning answers or study-plan proposals. One delivered response counts as one use; a conversation may consume several uses.</p>
          <p className="text-[var(--text-muted)]">Approved one-time base prices: USD $6.99 / $9.99 / $12.99. Current purchase availability is shown below. The final amount, currency, and applicable taxes are shown before payment.</p>
          <Link href="/product" className="inline-block text-[var(--purple)] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)]">See the software and how it works</Link>
        </section>
        <PricingPurchasePanel />

        <section className="max-w-2xl space-y-3 text-sm leading-relaxed" aria-labelledby="uses-heading">
          <h2 id="uses-heading" className="text-base font-bold">מה נחשב שימוש?</h2>
          <p>שימוש אחד הוא תשובה אחת של עוזר ה־AI שנמסרה לכם. זו יכולה להיות תשובה לשאלה או הצעה לתכנון. שיחה עם כמה תשובות צורכת כמה שימושים; החבילה אינה מבטיחה מספר מסוים של תוכניות מלאות.</p>
          <p className="text-[var(--text-muted)]">השימושים הם יחידות שירות של Syllo, ואינם טוקנים של OpenAI או של ספק מודל אחר. אין בעמוד הזה התחייבות למנוי או לחיוב מתחדש.</p>
        </section>

        <section className="max-w-2xl space-y-3 text-sm leading-relaxed" aria-labelledby="planning-heading">
          <h2 id="planning-heading" className="text-base font-bold">החלטות לימודים נשארות בידיים שלכם</h2>
          <p>העוזר מסייע בתכנון על בסיס המידע הזמין. הוא יכול לטעות, ואינו מחליף בדיקה מול הידיעון והגורמים המוסמכים באוניברסיטה. אין התחייבות לקבלה לקורס, לעמידה בדרישות התואר או לציון.</p>
          <p>מידע על ביטולים והחזרים מופיע ב<Link href="/refund-policy" className="text-[var(--purple)] underline underline-offset-4">מדיניות ההחזרים</Link>. שאלות על השירות? <Link href="/contact" className="text-[var(--purple)] underline underline-offset-4">צרו קשר</Link>.</p>
        </section>
      </div>
    </ProductShell>
  )
}
