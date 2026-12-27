import type { Metadata } from 'next'
import { Fund } from '../../../components/app/Fund.tsx'

export const metadata: Metadata = { title: 'The fund' }

export default function Page() {
  return <Fund />
}
