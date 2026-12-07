-- Rollback van 20261207120100_identity. DESTRUCTIEF: verwijdert alle accounts, rollen, sessies,
-- tokens, uitnodigingen en platformbeheerders. Alleen voor ontwikkeling, test en een bewuste,
-- afgesproken terugdraaiactie; in productie vooraf een back-up.
DROP FUNCTION IF EXISTS "create_system_roles"(uuid);
DROP FUNCTION IF EXISTS "lookup_invitation_by_token_hash"(text);
DROP TABLE IF EXISTS "platform_admin_sessions";
DROP TABLE IF EXISTS "platform_admins";
DROP TABLE IF EXISTS "tenant_invitations";
DROP TABLE IF EXISTS "password_reset_tokens";
DROP TABLE IF EXISTS "user_sessions";
DROP TABLE IF EXISTS "user_roles";
DROP TABLE IF EXISTS "roles";
DROP TABLE IF EXISTS "users";
DROP FUNCTION IF EXISTS "roles_protect_system"();
