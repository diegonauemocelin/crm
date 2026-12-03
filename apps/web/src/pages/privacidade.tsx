import { useEffect } from 'react'
import { BrandMark } from '@/components/layout/brand-logo'
import { useBranding } from '@/lib/branding'

/**
 * Política de privacidade e instruções de exclusão de dados do CRM (página pública, sem login). É o endereço pedido
 * pela Meta na análise do app (login do Instagram e publicação) e serve para qualquer integração de contas.
 */
export function PrivacidadePage() {
  const b = useBranding()
  const name = b.appName
  const contact = b.supportEmail
  useEffect(() => {
    document.title = `Política de privacidade · ${name}`
  }, [name])
  return (
    <div className="min-h-dvh bg-background">
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-10 text-sm leading-relaxed">
        <header className="flex items-center gap-3">
          <BrandMark className="size-10" />
          <div>
            <h1 className="text-2xl font-bold">Política de privacidade</h1>
            <p className="text-muted-foreground">{name}</p>
          </div>
        </header>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">1. Sobre este sistema</h2>
          <p>
            O {name} é o sistema interno de atendimento, vendas, marketing e logística da empresa, usado só pelos colaboradores com login. Esta página explica quais dados o
            sistema recebe quando uma conta do Instagram, do Facebook ou de outra rede é conectada a ele, para que servem e como pedir a exclusão.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">2. Dados que recebemos das contas conectadas</h2>
          <p>Quando o dono de uma conta profissional do Instagram (ou de uma página do Facebook) autoriza a conexão, o sistema recebe e guarda:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>o identificador e o nome de usuário da conta;</li>
            <li>o acesso (token) que permite publicar e ler as métricas em nome da conta, guardado criptografado;</li>
            <li>as publicações feitas pelo sistema e as métricas da conta e das publicações (alcance, curtidas, comentários, seguidores e similares).</li>
          </ul>
          <p>A senha da conta nunca passa pelo sistema: o login é feito na tela do próprio Instagram ou Facebook.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">3. Para que usamos</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Agendar e publicar as postagens que a equipe aprovou no sistema;</li>
            <li>Mostrar os resultados das publicações e da conta nos relatórios internos.</li>
          </ul>
          <p>Os dados não são vendidos nem repassados a terceiros e não são usados para anúncios.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">4. Por quanto tempo guardamos</h2>
          <p>Enquanto a conta estiver conectada. Ao desconectar, o acesso (token) é apagado e o sistema para de publicar e de ler métricas da conta.</p>
        </section>

        <section id="exclusao" className="space-y-2 scroll-mt-6">
          <h2 className="text-lg font-semibold">5. Como pedir a exclusão dos dados</h2>
          <p>Qualquer uma destas formas encerra o acesso do sistema à conta:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>No Instagram: Configurações › Apps e sites › Ativos, escolha o app e toque em Remover.</li>
            <li>No Facebook: Configurações › Apps e sites, escolha o app e clique em Remover.</li>
            <li>No sistema, um administrador apaga a conta em Marketing › Postagens › Contas.</li>
            {contact && (
              <li>
                Por e-mail, pedindo a exclusão de todos os dados da conta:{' '}
                <a className="underline underline-offset-2" href={`mailto:${contact}`}>
                  {contact}
                </a>
                .
              </li>
            )}
          </ol>
          <p>Depois do pedido, o acesso e os dados da conta guardados pelo sistema são apagados.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">6. Segurança</h2>
          <p>O acesso ao sistema exige login de colaborador, e os acessos às contas conectadas ficam criptografados no banco de dados.</p>
        </section>

        {(contact || b.companyInfo) && (
          <section className="space-y-2">
            <h2 className="text-lg font-semibold">7. Contato</h2>
            {contact && <p>E-mail: {contact}</p>}
            {b.companyInfo && <p className="whitespace-pre-line text-muted-foreground">{b.companyInfo}</p>}
          </section>
        )}
      </main>
    </div>
  )
}
