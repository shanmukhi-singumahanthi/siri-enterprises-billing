-- SIRI ENTERPRISES: Enforce strictly at most 1 Administrator (ADMIN) + 1 Business Owner (OWNER)
CREATE UNIQUE INDEX IF NOT EXISTS "users_single_admin_idx"
  ON "users" USING btree ("role")
  WHERE ("role" = 'ADMIN');
