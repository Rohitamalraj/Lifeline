import type { Metadata } from 'next'
import { Protect } from '../../../components/app/Protect.tsx'

export const metadata: Metadata = { title: 'Protect a pool' }

export default function Page() {
  return <Protect />
}
