import 'reflect-metadata'
import './common/types'
import { Logger as NestLogger, ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import cookieParser from 'cookie-parser'
import { json, type NextFunction, raw, type Request, type Response, text } from 'express'
import helmet from 'helmet'
import { Logger } from 'nestjs-pino'
import { AppModule } from './app.module'
import { safeEqual } from './common/crypto'
import { validationExceptionFactory } from './common/validacao'
import { env } from './config/env'

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, bodyParser: false })
  app.useLogger(app.get(Logger))

  // A API fica atrás de dois proxies (Nginx do servidor + Nginx do container). Confia só em redes privadas,
  // então o IP do cliente vem do X-Forwarded-For sem permitir que o próprio cliente o falsifique.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal')
  app.disable('x-powered-by')
  // A importação de planilha recebe o CSV no corpo: limite maior só nessa rota (o Nginx também limita a 2 MB).
  app.use('/api/atendimentos/importar', json({ limit: '2mb' }))
  // Etiqueta da Azul: o XML da NF-e vai no corpo.
  // Agenda: arquivo de contatos do celular (sem as fotos) e a lista escolhida na prévia.
  app.use(['/api/whatsapp/contatos/previa', '/api/whatsapp/contatos/salvar'], json({ limit: '2mb' }))
  // Páginas vistas chegam como texto (sendBeacon não faz pré-verificação de CORS) e são pequenas.
  app.use('/api/public/rastreamento/coleta', text({ type: () => true, limit: '8kb' }))
  app.use('/api/public/captura/enviar', text({ type: () => true, limit: '16kb' }))
  // Inscrição do Web Push da loja (endereço do serviço de notificação + chaves): pequena.
  app.use(['/api/public/webpush/inscrever', '/api/public/webpush/cancelar'], text({ type: () => true, limit: '4kb' }))
  // O webhook do Meta é validado pela assinatura do corpo exato que chegou: precisa do corpo bruto.
  app.use('/api/webhooks/meta', raw({ type: () => true, limit: '1mb' }))
  // Eventos do WhatsApp (rede interna): mensagens com miniaturas de foto/vídeo podem passar de 1 MB. O histórico que o
  // WhatsApp manda ao ler o QR Code (messages.set) vem num pedido só e pode ter dezenas de MB: limite maior só com o segredo.
  const whatsappEvents = json({ limit: '5mb' })
  const whatsappHistory = json({ limit: '120mb' })
  app.use('/api/webhooks/whatsapp', (req: Request, res: Response, next: NextFunction) =>
    (env.evolutionWebhookSecret && safeEqual(req.path.slice(1), env.evolutionWebhookSecret) ? whatsappHistory : whatsappEvents)(req, res, (err?: unknown) => {
      // Pedaço recusado (ex.: maior que o limite): fica no log, para entender uma importação do histórico que não chegou.
      if (err) new NestLogger('WhatsappWebhook').warn(`Evento do WhatsApp recusado: ${(err as Error).message} (${req.headers['content-length'] ?? '?'} bytes)`)
      next(err)
    }),
  )
  // Resultado das consultas da Tcar: páginas de 200 produtos com referências e filiais, e as fotos de um produto (até 6,
  // em base64; a Tcar corta em 16 MB de imagem por resposta). O contato (ping) é pequeno.
  app.use('/api/webhooks/tcar/report', json({ limit: '24mb' }))
  app.use('/api/webhooks/tcar', json({ limit: '5mb' }))
  app.useBodyParser('json', { limit: '1mb' })
  app.useBodyParser('urlencoded', { limit: '1mb', extended: false })

  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } }))
  app.use(cookieParser())
  app.setGlobalPrefix('api')
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      stopAtFirstError: true,
      // Mensagens em português, dizendo o campo e o que corrigir.
      exceptionFactory: validationExceptionFactory,
    }),
  )
  app.enableShutdownHooks()

  if (!env.isProd || process.env.SWAGGER_ENABLED === 'true') {
    const config = new DocumentBuilder()
      .setTitle('CRM - API')
      .setDescription('API REST do CRM. Autenticação por cookie de sessão + header X-CSRF-Token em métodos de escrita.')
      .setVersion(process.env.npm_package_version ?? 'dev')
      .addCookieAuth('crm_at')
      .build()
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config))
  }

  await app.listen(env.port, '0.0.0.0')
}

void bootstrap()
