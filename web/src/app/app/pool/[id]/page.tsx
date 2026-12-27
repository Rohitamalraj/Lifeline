import type { Metadata } from 'next'
import { Pool } from '../../../../components/app/Pool.tsx'

export const metadata: Metadata = { title: 'Pool' }

export default function Page() {
  return <Pool />
}
