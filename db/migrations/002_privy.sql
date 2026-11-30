-- Privy authentication: a session belongs to a subject (Privy DID, or a wallet
-- address for wallet-only sessions) and carries the wallets proven for that subject.
ALTER TABLE sessions ADD COLUMN subject TEXT;
ALTER TABLE sessions ADD COLUMN wallets_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE sessions ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'siwe';
ALTER TABLE sessions ADD COLUMN profile_json TEXT;
UPDATE sessions SET subject = address WHERE subject IS NULL;
-- the wallet that must pay an order (proven to belong to the order owner)
ALTER TABLE orders ADD COLUMN payer_address TEXT;
