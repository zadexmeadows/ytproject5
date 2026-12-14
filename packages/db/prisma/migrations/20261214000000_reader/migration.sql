ALTER TABLE streams ADD COLUMN lease_token text, ADD COLUMN lease_until timestamptz, ADD COLUMN last_read_at timestamptz;
ALTER TABLE chat_authors ADD COLUMN provisional_key text;
CREATE UNIQUE INDEX chat_authors_provisional_key_key ON chat_authors(provisional_key);
CREATE INDEX chat_messages_stream_time_idx ON chat_messages(stream_id,captured_at,id);
