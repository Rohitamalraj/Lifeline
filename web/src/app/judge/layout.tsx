import { Shell } from '../../components/app/Shell.tsx'
import '../app/app.css'

export default function Layout({ children }: { children: React.ReactNode }) {
  return <Shell>{children}</Shell>
}
