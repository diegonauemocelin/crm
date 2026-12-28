import { useAuth } from '@/lib/auth'

/** Painel do gestor (app no celular), mesma regra da API: Administrador, quem vê todas as pré-vendas ou os relatórios. */
export function useIsManager() {
  const { me } = useAuth()
  if (!me) return false
  if (me.role.isSystem) return true
  const pre = me.permissions.pre_vendas
  return (pre?.view === true && pre.scope === 'ALL') || me.permissions.relatorios?.view === true
}
