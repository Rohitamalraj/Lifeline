import type { Metadata } from 'next'
import { Pools } from '../../components/app/Pools.tsx'

export const metadata: Metadata = { title: 'Pools' }

export default function Page() {
  return <Pools />
}
