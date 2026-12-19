-- Pairing credentials and routing IDs are separate from the public device ID.
ALTER TABLE clickers ADD COLUMN transmitter_id TEXT;
