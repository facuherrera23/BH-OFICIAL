-- Avatar del contacto en conversaciones Zernio (03/12/2026).
-- Aditiva: agrega una columna nullable, no toca datos existentes.
ALTER TABLE public.zernio_conversations
  ADD COLUMN IF NOT EXISTS contact_avatar text;

COMMENT ON COLUMN public.zernio_conversations.contact_avatar IS
  'URL de la foto del contacto (participantPicture de la Inbox API de Zernio). Se completa por sync/backfill; puede ser NULL para contactos sin foto.';
