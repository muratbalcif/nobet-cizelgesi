-- Add Firebase as an optional identity provider. Existing local users and password
-- hashes are preserved; only Firebase-native users may have a NULL passwordHash.
ALTER TABLE "User" ADD COLUMN "firebaseUid" TEXT;

CREATE UNIQUE INDEX "User_firebaseUid_key" ON "User"("firebaseUid");

ALTER TABLE "User" ALTER COLUMN "passwordHash" DROP NOT NULL;
