import ProductShell from '../../features/shell/components/ProductShell'
import ContactContent from './ContactContent'

export const metadata = { title: 'יצירת קשר — Syllo' }

export default function ContactPage() {
  return (
    <ProductShell title="יצירת קשר" titleEn="Contact" subtitle="שאלות על התכנון, החשבון או פרטיות" subtitleEn="Planning, account or privacy questions" width="narrow">
      <ContactContent />
    </ProductShell>
  )
}
