import type { Metadata } from 'next'
import { Judge } from '../../components/app/Judge.tsx'

export const metadata: Metadata = { title: 'Check our claims | Lifeline', description: 'Runs a bank run on Stellar testnet and checks every claim Lifeline makes, with transaction links.' }

export default function Page() {
  return <Judge />
}
