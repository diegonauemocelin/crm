// Importações de NF-e em segundo plano: o id fica guardado no navegador e o sistema acompanha a importação de qualquer
// tela (montado no layout). Quando termina, avisa com o resumo; se o servidor reiniciou no meio (ex.: atualização),
// avisa que foi interrompida para importar de novo (as notas já gravadas são puladas pela chave).

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'

const KEY = 'fretes.nfe.importando'
const EVT = 'nfe-importacao'
const MAX_AGE = 12 * 3_600_000

export type NfeImportStatus =
  | { status: 'RODANDO'; done: number; total: number; startedAt: string }
  | { status: 'CONCLUIDA'; counts: { novas: number; existentes: number; canceladas: number; ignoradas: number; erros: number; pedidosCriados: number; ctesLigados: number }; fileNames: string; at: string }
  | { status: 'INTERROMPIDA' }

function read(): { id: string; at: number }[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as { id: string; at: number }[]
    return Array.isArray(v) ? v.filter((x) => typeof x?.id === 'string' && Date.now() - x.at < MAX_AGE) : []
  } catch {
    return []
  }
}

function write(list: { id: string; at: number }[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    /* sem armazenamento local: acompanha só enquanto a janela estiver aberta */
  }
  window.dispatchEvent(new Event(EVT))
}

export function addPendingImport(id: string) {
  write([...read().filter((x) => x.id !== id), { id, at: Date.now() }])
}

function removePendingImport(id: string) {
  write(read().filter((x) => x.id !== id))
}

/** Importações acompanhadas (atualiza quando outra tela ou aba muda a lista). */
export function usePendingImports() {
  const [list, setList] = useState(read)
  useEffect(() => {
    const on = () => setList(read())
    window.addEventListener(EVT, on)
    window.addEventListener('storage', on)
    return () => {
      window.removeEventListener(EVT, on)
      window.removeEventListener('storage', on)
    }
  }, [])
  return list
}

export function useImportStatus(id: string) {
  return useQuery({
    queryKey: ['fretes', 'nfe', 'situacao', id],
    queryFn: () => api.get<NfeImportStatus>(`/fretes/nfe/importacoes/${id}/situacao`),
    refetchInterval: (q) => (q.state.data && q.state.data.status !== 'RODANDO' ? false : 4000),
  })
}

function Watch({ id }: { id: string }) {
  const qc = useQueryClient()
  const s = useImportStatus(id)
  const d = s.data
  useEffect(() => {
    if (!d || d.status === 'RODANDO') return
    removePendingImport(id)
    void qc.invalidateQueries({ queryKey: ['fretes'] })
    if (d.status === 'CONCLUIDA') {
      const c = d.counts
      toast.success('Importação das NF-e concluída', {
        description: `${c.novas} nota(s) nova(s), ${c.pedidosCriados} pedido(s) criado(s), ${c.ctesLigados} CT-e casado(s)${c.existentes ? `, ${c.existentes} já importada(s)` : ''}${c.erros ? `, ${c.erros} com erro` : ''}.`,
        duration: 15_000,
      })
    } else
      toast.error('A importação das NF-e foi interrompida', {
        description: 'O servidor reiniciou no meio (por exemplo, numa atualização). Importe os arquivos de novo: as notas que já entraram são puladas.',
        duration: 30_000,
      })
  }, [d, id, qc])
  // Sem permissão ou sessão encerrada: para de acompanhar.
  useEffect(() => {
    if (s.error) removePendingImport(id)
  }, [s.error, id])
  return null
}

/** Montado no layout: acompanha as importações de NF-e em segundo plano e avisa quando terminam. */
export function NfeImportWatcher() {
  const list = usePendingImports()
  return (
    <>
      {list.map((x) => (
        <Watch key={x.id} id={x.id} />
      ))}
    </>
  )
}
