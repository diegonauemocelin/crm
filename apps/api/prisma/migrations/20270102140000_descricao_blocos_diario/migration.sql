-- Descrição em blocos: conferência diária dos produtos gravados (situação FORA_DO_PADRAO, texto livre).
-- Quando a descrição da loja é trocada fora do CRM (ex.: pelo ERP), a nova vira a original e a anterior fica guardada aqui.
ALTER TABLE "descricao_blocos" ADD COLUMN "originalAnterior" TEXT;
ALTER TABLE "descricao_blocos" ADD COLUMN "checkedAt" TIMESTAMP(3);
