import type * as React from 'react'
import { Link, useLocation } from 'react-router'
import { NavFooterLinks, NavMain } from '@/components/nav-main'
import { NavUser } from '@/components/nav-user'
import { BrandMark } from '@/components/layout/brand-logo'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar'
import { useAuth } from '@/lib/auth'
import { useBranding } from '@/lib/branding'
import { visibleNavigation } from '@/lib/navigation'
import { useSistemaAtual } from '@/lib/sistema-atual'
import { GRUPOS_GERAIS, menuDoSistema, SISTEMAS } from '@/lib/sistemas'
import { SistemaSwitcher } from './layout/sistemas-menu'

/**
 * Sidebar do layout Moderno, baseada no block sidebar-07 (recolhe para ícones). No visual "Por sistema", mostra só o
 * sistema aberto, com a troca de sistema no topo.
 */
export function AppSidebar({ porSistema = false, ...props }: React.ComponentProps<typeof Sidebar> & { porSistema?: boolean }) {
  const { can, me } = useAuth()
  const branding = useBranding()
  const { atual } = useSistemaAtual()
  const { pathname } = useLocation()
  const groups = visibleNavigation(can, !!me?.role.isSystem, me?.hiddenScreens)
  // Na escolha do sistema não há menu lateral: a pessoa ainda não está em nenhum sistema.
  if (porSistema && pathname === '/sistemas') return null
  // Por sistema: os grupos do sistema no corpo do menu e os gerais (Sugestões, Trilha, Atualizações) no rodapé.
  const doSistema = porSistema ? menuDoSistema(groups, atual).filter((g) => !GRUPOS_GERAIS.includes(g.title)) : groups
  const gerais = porSistema ? groups.filter((g) => GRUPOS_GERAIS.includes(g.title)) : []
  // O grupo com o nome do sistema (ou o único) fica sem título: o nome já está na troca de sistema logo acima.
  const nome = SISTEMAS.find((s) => s.id === atual)?.nome
  const semTitulo = doSistema.filter((g, i) => g.title === nome || (doSistema.length === 1 && i === 0)).map((g) => g.title)

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link to="/">
                <BrandMark />
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">{branding.appName}</span>
                  <span className="truncate text-xs text-muted-foreground">{me?.role.name}</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        {porSistema && <SistemaSwitcher />}
      </SidebarHeader>
      <SidebarContent>
        <NavMain groups={doSistema} plain={porSistema ? semTitulo : undefined} />
      </SidebarContent>
      <SidebarFooter>
        {porSistema && <NavFooterLinks groups={gerais} />}
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
