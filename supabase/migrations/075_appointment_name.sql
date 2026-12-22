-- What each business calls its appointments ("Visita", "Orçamento"...).
-- Existing rows keep the name the bot used until now; new ones start neutral.
ALTER TABLE calendar_configs
  ADD COLUMN IF NOT EXISTS appointment_name text NOT NULL DEFAULT 'Demonstração'
  CHECK (char_length(appointment_name) BETWEEN 1 AND 40);
ALTER TABLE calendar_configs ALTER COLUMN appointment_name SET DEFAULT 'Agendamento';
