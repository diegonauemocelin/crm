-- Idioma dos textos fixos do formulário de captura (pt, es, en): pop-up da loja internacional.
ALTER TABLE "capture_forms" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'pt';
