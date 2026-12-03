import { CalculatorIcon, ExternalLinkIcon, HistoryIcon, LogOutIcon, MoreVerticalIcon } from 'lucide-react'
import { useEffect } from 'react'
import { NavLink, Outlet } from 'react-router'
import { BrandMark } from '@/components/layout/brand-logo'
import { ThemeToggle } from '@/components/layout/theme-toggle'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useAuth } from '@/lib/auth'
import { useBranding } from '@/lib/branding'
import { cn } from '@/lib/utils'

/** Janela aberta como app de Cotação: fica só na cotação de frete, sem o menu do CRM. */
export const COTACAO_APP_FLAG = 'crm-cotacao-app'

/**
 * App de Cotação do computador (instalado pelo Chrome/Edge em /cotacao-app): só a cotação de frete e o histórico,
 * para quem só cota. As telas são as mesmas da Logística e Fretes (mesmas tabelas, regras e permissões).
 */
export function CotacaoAppShell() {
  const { me, logout } = useAuth()
  const b = useBranding()
  useEffect(() => {
    try {
      sessionStorage.setItem(COTACAO_APP_FLAG, '1')
    } catch {
      /* sem sessionStorage: segue normal */
    }
    document.title = `Cotação de frete · ${b.shortName || b.appName}`
  }, [b.shortName, b.appName])
  const tab = ({ isActive }: { isActive: boolean }) => cn('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium', isActive ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground')
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <header className="flex shrink-0 items-center gap-3 border-b px-4 py-2">
        <BrandMark className="size-7" />
        <span className="font-semibold">Cotação de frete</span>
        <nav className="ml-4 flex gap-1" aria-label="Menu do app de Cotação">
          <NavLink to="/cotacao-app" end className={tab}>
            <CalculatorIcon className="size-4" aria-hidden /> Nova cotação
          </NavLink>
          <NavLink to="/cotacao-app/cotacoes" className={tab}>
            <HistoryIcon className="size-4" aria-hidden /> Histórico
          </NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <span className="hidden text-sm text-muted-foreground sm:inline">{me?.name}</span>
          <ThemeToggle />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Mais opções">
                <MoreVerticalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => window.open('/?completo=1', '_blank')}>
                <ExternalLinkIcon /> Abrir o CRM completo
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void logout()}>
                <LogOutIcon /> Sair
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <Outlet />
      </main>
    </div>
  )
}
