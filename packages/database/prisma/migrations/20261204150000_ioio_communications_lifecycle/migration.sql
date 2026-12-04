ALTER TABLE "User" ADD COLUMN "ioioLastWebActiveAt" TIMESTAMP(3),
  ADD COLUMN "ioioLastCompanionActiveAt" TIMESTAMP(3);

CREATE TABLE "IoioStaffMailSubmission" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "senderId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "test" BOOLEAN NOT NULL,
  "status" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "IoioStaffMailSubmission_organizationId_senderId_createdAt_idx"
  ON "IoioStaffMailSubmission" ("organizationId", "senderId", "createdAt");

CREATE TABLE "IoioInactivityCycle" (
  "userId" TEXT NOT NULL,
  "baseline" TIMESTAMP(3) NOT NULL,
  "organizationId" TEXT NOT NULL,
  "warningState" TEXT NOT NULL DEFAULT 'pending',
  "warnedAt" TIMESTAMP(3),
  "removalState" TEXT,
  "removedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("userId", "baseline")
);
CREATE INDEX "IoioInactivityCycle_organizationId_removalState_idx"
  ON "IoioInactivityCycle" ("organizationId", "removalState");

ALTER TABLE "IoioStaffMailSubmission" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "IoioInactivityCycle" ENABLE ROW LEVEL SECURITY;

-- Serialize new memberships with the account removal transaction.
CREATE FUNCTION public.ioio_guard_membership_for_removed_accounts() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE removed_at timestamp;
BEGIN
  SELECT "deletedAt" INTO removed_at FROM public."User"
  WHERE id = NEW."userId" FOR SHARE;
  IF removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot add membership to a removed account' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ioio_guard_membership_for_removed_accounts
BEFORE INSERT OR UPDATE OF "userId", "roles", "organizationId" ON public."UserOrganization"
FOR EACH ROW EXECUTE FUNCTION public.ioio_guard_membership_for_removed_accounts();
