import type { Metadata } from 'next'
import { Check } from '../../../components/app/Check.tsx'

export const metadata: Metadata = { title: 'Live pool checker' }

export default function Page() {
  return <Check />
}
