import type { Metadata } from 'next'
import { Anton, IBM_Plex_Mono, Inter_Tight } from 'next/font/google'
import 'lenis/dist/lenis.css'
import './globals.css'

const sans = Inter_Tight({ subsets: ['latin'], variable: '--sans' })
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--mono' })
const slab = Anton({ subsets: ['latin'], weight: '400', variable: '--slab' })

export const metadata: Metadata = {
  title: 'Lifeline: the emergency fund that keeps withdrawals open',
  description: 'A shared emergency fund on Stellar that tops up a lending pool when it runs short of cash, so people can still withdraw. Start a bank run on testnet and watch.',
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${slab.variable}`}>
      <body>
        <noscript><style>{'.intro{display:none!important}'}</style></noscript>
        {children}
      </body>
    </html>
  )
}
