import { ChevronRightIcon } from 'lucide-react'
import { useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@/components/ui/sidebar'
import { useNavBadges } from '@/lib/nav-badges'
import { findNavItem, type NavGroup, type NavItem } from '@/lib/navigation'

/** Itens seguidos com o mesmo submenu (section) ficam juntos; os demais, sozinhos. */
export function bySection(items: NavItem[]): ({ item: NavItem } | { section: string; items: NavItem[] })[] {
  const out: ({ item: NavItem } | { section: string; items: NavItem[] })[] = []
  for (const item of items) {
    const last = out[out.length - 1]
    if (!item.section) out.push({ item })
    else if (last && 'section' in last && last.section === item.section) last.items.push(item)
    else out.push({ section: item.section, items: [item] })
  }
  // Seção que ficou com uma tela só (pelo perfil) não precisa de submenu.
  return out.map((e) => ('section' in e && e.items.length === 1 ? { item: e.items[0]! } : e))
}

const SECOES_ABERTAS = 'crm-menu-secoes'
function secoesAbertas(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(SECOES_ABERTAS) ?? '{}') as unknown
    return v && typeof v === 'object' ? (v as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}

/**
 * Submenu recolhível (ex.: Fretes › Operação): abre sozinho quando a tela atual está nele e lembra, neste navegador,
 * as seções que a pessoa deixou abertas (quem usa Etiquetas todo dia não precisa abrir Operação de novo).
 */
function Section({ title, items, current }: { title: string; items: NavItem[]; current: string | undefined }) {
  const Icon = items[0]!.icon
  const [open, setOpen] = useState(() => items.some((i) => i.to === current) || secoesAbertas()[title] === true)
  const toggle = (v: boolean) => {
    setOpen(v)
    try {
      localStorage.setItem(SECOES_ABERTAS, JSON.stringify({ ...secoesAbertas(), [title]: v }))
    } catch {
      // Sem armazenamento (janela privada): só não lembra.
    }
  }
  return (
    <Collapsible asChild open={open} onOpenChange={toggle} className="group/section">
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton tooltip={title}>
            <Icon />
            <span>{title}</span>
            <ChevronRightIcon className="ml-auto transition-transform group-data-[state=open]/section:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {items.map((item) => (
              <SidebarMenuSubItem key={item.to}>
                <SidebarMenuSubButton asChild isActive={item.to === current}>
                  <NavLink to={item.to}>
                    <span>{item.title}</span>
                  </NavLink>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  )
}

function Items({ items, size }: { items: NavItem[]; size?: 'sm' }) {
  const { pathname, search } = useLocation()
  const current = findNavItem(pathname, search)?.item.to
  const isActive = (to: string) => to === current
  const badge = useNavBadges()
  return (
    <SidebarMenu>
      {bySection(items).map((entry) => {
        if ('section' in entry) return <Section key={`s-${entry.section}-${entry.items.some((i) => i.to === current)}`} title={entry.section} items={entry.items} current={current} />
        const { item } = entry
        return (
          <SidebarMenuItem key={item.to}>
            <SidebarMenuButton asChild isActive={isActive(item.to)} tooltip={item.title} size={size}>
              <NavLink to={item.to} end={item.to === '/'}>
                <item.icon />
                <span>{item.title}</span>
              </NavLink>
            </SidebarMenuButton>
            {item.phase && <SidebarMenuBadge className="text-xs font-normal text-muted-foreground">Em breve</SidebarMenuBadge>}
            {badge(item.to).n > 0 && (
              <SidebarMenuBadge className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground tabular-nums" aria-label={`${badge(item.to).n} ${badge(item.to).label}`}>
                {badge(item.to).n}
              </SidebarMenuBadge>
            )}
          </SidebarMenuItem>
        )
      })}
    </SidebarMenu>
  )
}

/**
 * Menu do layout Moderno (adaptado do block sidebar-07 do shadcn/ui). Grupos recolhíveis, com tooltip no modo ícone.
 * `plain`: grupos sem título (no visual "Por sistema", o grupo com o nome do sistema: o título só repetiria o nome).
 */
export function NavMain({ groups, plain = [] }: { groups: NavGroup[]; plain?: string[] }) {
  return (
    <>
      {groups.map((group, index) =>
        // Primeiro grupo com um item só (Início) fica sem título; os demais são recolhíveis.
        plain.includes(group.title) || (index === 0 && group.items.length === 1) ? (
          <SidebarGroup key={group.title} className="py-1">
            <Items items={group.items} />
          </SidebarGroup>
        ) : (
          <Collapsible key={group.title} defaultOpen className="group/collapsible">
            <SidebarGroup className="py-1">
              <SidebarGroupLabel asChild>
                <CollapsibleTrigger className="w-full">
                  {group.title}
                  <ChevronRightIcon className="ml-auto transition-transform group-data-[state=open]/collapsible:rotate-90" />
                </CollapsibleTrigger>
              </SidebarGroupLabel>
              <CollapsibleContent>
                <Items items={group.items} />
              </CollapsibleContent>
            </SidebarGroup>
          </Collapsible>
        ),
      )}
    </>
  )
}

/** Rodapé do menu (visual "Por sistema"): Sugestões, Trilha e Atualizações, compactos, fora da lista do sistema. */
export function NavFooterLinks({ groups }: { groups: NavGroup[] }) {
  const items = groups.flatMap((g) => g.items)
  if (items.length === 0) return null
  return (
    <SidebarGroup className="p-0">
      <Items items={items} size="sm" />
    </SidebarGroup>
  )
}
