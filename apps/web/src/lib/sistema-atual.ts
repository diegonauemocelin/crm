import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { useAuth } from './auth'
import { findNavItem, visibleNavigation } from './navigation'
import { sistemaDoGrupo, sistemasVisiveis } from './sistemas'

const ULTIMO_KEY = 'crm-sistema'
const DIRETO_KEY = 'crm-sistema-direto'
const TELA_KEY = 'crm-sistema-tela'

/** Preferências do visual "Por sistema" (deste navegador): o último sistema usado e se entra direto nele. */
export const prefsSistema = {
  ultimo(): string | null {
    try {
      return localStorage.getItem(ULTIMO_KEY)
    } catch {
      return null
    }
  },
  direto(): boolean {
    try {
      return localStorage.getItem(DIRETO_KEY) === '1'
    } catch {
      return false
    }
  },
  setDireto(v: boolean) {
    try {
      localStorage.setItem(DIRETO_KEY, v ? '1' : '0')
    } catch {
      // navegador sem armazenamento: vale só nesta tela
    }
  },
  setUltimo(id: string) {
    try {
      localStorage.setItem(ULTIMO_KEY, id)
    } catch {
      // idem
    }
  },
  /** Última tela do menu aberta (o endereço do item do menu, não o do registro), para "Continuar de onde parou". */
  ultimaTela(): string | null {
    try {
      return localStorage.getItem(TELA_KEY)
    } catch {
      return null
    }
  },
  setUltimaTela(to: string) {
    try {
      localStorage.setItem(TELA_KEY, to)
    } catch {
      // idem
    }
  },
}

/** Menu da pessoa, os sistemas dela e o sistema aberto (o da tela atual; fora do menu, o último usado). */
export function useSistemaAtual() {
  const { can, me } = useAuth()
  const { pathname, search } = useLocation()
  const grupos = visibleNavigation(can, !!me?.role.isSystem, me?.hiddenScreens)
  const sistemas = sistemasVisiveis(grupos)
  const naRota = findNavItem(pathname, search)
  const daRota = sistemaDoGrupo(naRota?.group.title)
  const tela = daRota ? naRota?.item.to : undefined
  useEffect(() => {
    if (daRota) prefsSistema.setUltimo(daRota)
    if (tela) prefsSistema.setUltimaTela(tela)
  }, [daRota, tela])
  const guardado = prefsSistema.ultimo()
  const atual = daRota ?? (sistemas.some((s) => s.id === guardado) ? guardado : (sistemas[0]?.id ?? null))
  return { grupos, sistemas, atual }
}
