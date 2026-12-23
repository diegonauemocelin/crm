import { useQuery } from '@tanstack/react-query'
import { FileIcon, Loader2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api } from '@/lib/api'
import type { WhatsappNumber } from '@/lib/email'
import { EMAIL_TEMPLATES, type EmailTemplate } from '@/lib/email-modelos'
import { cn } from '@/lib/utils'

type Picked = { name: string; subject: string; preheader: string; blocks: unknown[] } | null

/** Desenho da miniatura: cada parte do modelo vira uma faixa (banner escuro, faixa amarela, produtos em grade...). */
function Sketch({ t }: { t: EmailTemplate }) {
  return (
    <div className="flex h-44 flex-col gap-1 overflow-hidden rounded-md border bg-white p-2">
      <div className="mx-auto mb-0.5 h-2.5 w-16 rounded-sm bg-neutral-800" />
      <div className="h-0.5 rounded-full bg-[#EBA736]" />
      {t.sketch.map((s, i) =>
        s === 'banner' ? (
          <div key={i} className="h-9 shrink-0 rounded-sm bg-neutral-700" />
        ) : s === 'faixa' ? (
          <div key={i} className="h-4 shrink-0 rounded-sm bg-[#EBA736]" />
        ) : s === 'titulo' ? (
          <div key={i} className="h-2 w-3/4 shrink-0 rounded-sm bg-neutral-700" />
        ) : s === 'texto' ? (
          <div key={i} className="h-1.5 w-full shrink-0 rounded-sm bg-neutral-300" />
        ) : s === 'imagem' ? (
          <div key={i} className="h-7 shrink-0 rounded-sm bg-neutral-200" />
        ) : s === 'video' ? (
          <div key={i} className="h-7 shrink-0 rounded-sm bg-neutral-600" />
        ) : s === 'cards' || s === 'produtos' ? (
          <div key={i} className="grid shrink-0 grid-cols-3 gap-1">
            {[0, 1, 2].map((k) => (
              <div key={k} className={cn('rounded-sm', s === 'produtos' ? 'h-6 bg-neutral-200' : 'h-4 bg-[#EBA736]/40')} />
            ))}
          </div>
        ) : s === 'carrinho' ? (
          <div key={i} className="h-8 shrink-0 rounded-sm border border-neutral-300" />
        ) : (
          <div key={i} className={cn('mx-auto h-3 w-1/2 shrink-0 rounded-sm', s === 'whats' ? 'bg-[#25D366]' : 'bg-[#EBA736]')} />
        ),
      )}
    </div>
  )
}

/**
 * Primeiro passo de uma campanha (ou modelo de automação): escolher o layout pronto ou começar em branco. Depois a
 * pessoa troca os textos entre colchetes, as imagens e os produtos no editor.
 */
export function TemplateGallery({ open, automation, pending, onClose, onPick }: { open: boolean; automation?: boolean; pending: boolean; onClose: () => void; onPick: (t: Picked) => void }) {
  const numbers = useQuery({ queryKey: ['email-whatsapp'], queryFn: () => api.get<WhatsappNumber[]>('/email/whatsapp'), enabled: open })
  // Carrinho abandonado só funciona nas automações (os produtos do carrinho entram no envio para cada lead).
  const list = automation ? [...EMAIL_TEMPLATES].sort((a, b) => Number(b.id === 'carrinho') - Number(a.id === 'carrinho')) : EMAIL_TEMPLATES.filter((t) => t.id !== 'carrinho')
  const pick = (t: EmailTemplate) => {
    const phone = numbers.data?.[0]?.phone ?? ''
    // Sem número de WhatsApp cadastrado, o modelo sai sem o botão de WhatsApp (o servidor recusa o botão sem número).
    onPick({ name: t.name, subject: t.subject, preheader: t.preheader, blocks: t.blocks(phone).filter((b) => b.type !== 'whatsapp' || !!phone) })
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Escolha o modelo do e-mail</DialogTitle>
          <DialogDescription>Todos com o logo, as cores e o rodapé da empresa. Depois é só trocar os textos entre colchetes, as imagens e os produtos. Preço, prazo e condição ficam para preencher.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <button type="button" disabled={pending} onClick={() => onPick(null)} className="flex flex-col gap-2 rounded-lg border p-2 text-left transition hover:border-primary disabled:opacity-60">
            <div className="flex h-44 items-center justify-center rounded-md border border-dashed text-muted-foreground">
              <FileIcon className="size-8" />
            </div>
            <div>
              <p className="text-sm font-semibold">Em branco</p>
              <p className="text-xs text-muted-foreground">Monte do zero com os blocos.</p>
            </div>
          </button>
          {list.map((t) => (
            <button key={t.id} type="button" disabled={pending} onClick={() => pick(t)} className="flex flex-col gap-2 rounded-lg border p-2 text-left transition hover:border-primary disabled:opacity-60">
              <Sketch t={t} />
              <div>
                <p className="text-sm font-semibold">{t.name}</p>
                <p className="text-xs text-muted-foreground">{t.purpose}</p>
              </div>
            </button>
          ))}
        </div>
        {pending && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Criando…
          </p>
        )}
        <div className="flex justify-end">
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancelar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
