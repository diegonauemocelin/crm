-- Avisos de pré-venda e de cliente a chamar: pop-up na tela ou só a marca no sino (por usuário).
ALTER TABLE "users" ADD COLUMN "attendancePopups" BOOLEAN NOT NULL DEFAULT true;
