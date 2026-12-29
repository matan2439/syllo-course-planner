'use client'

import ProductShell from '../shell/components/ProductShell'
import PricingPurchasePanel from './PricingPurchasePanel'
import PricingDisclosures from './PricingDisclosures'
import { useLocale } from '../locale/LocaleProvider'

/** Localized information and disclosures, not checkout or a purchase commitment. */
export default function PricingPageContent() {
  const { t } = useLocale()
  return (
    <ProductShell title={t('חבילות ומחירים','Plans and pricing')} width="narrow">
      <div className="space-y-6">
        <PricingPurchasePanel />
        <PricingDisclosures />
      </div>
    </ProductShell>
  )
}
