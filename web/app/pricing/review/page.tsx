import { notFound } from 'next/navigation'
import PricingProposalReview from '../../../features/billing/PricingProposalReview'

// This route is for visual review only. An unknown environment fails closed.
export const dynamic = 'force-dynamic'
export const metadata = { title: 'Syllo | Pricing design review', robots: { index: false, follow: false } }

export default function PricingReviewPage() {
  if (process.env.VERCEL_ENV !== 'preview' && !(process.env.NODE_ENV === 'development' && !process.env.VERCEL_ENV)) {
    notFound()
  }
  return <PricingProposalReview />
}
