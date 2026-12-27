import type { Metadata } from 'next'
import { Shell } from '../../components/app/Shell.tsx'
import './app.css'

export const metadata: Metadata = { title: { default: 'Pools | Lifeline', template: '%s | Lifeline' }, description: 'Save, borrow, back the emergency fund, or protect a pool, on Stellar testnet.' }

export default function Layout({ children }: { children: React.ReactNode }) {
  return <Shell>{children}</Shell>
}
