-- First-login password change for seeded and invited operators.
ALTER TABLE "user" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

-- Single-use invitation links that grant a platform role. Only the SHA-256 of
-- the token is stored.
CREATE TABLE "platformInvitation" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "invitedById" TEXT NOT NULL,
    "invitedByEmail" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platformInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "platformInvitation_tokenHash_key" ON "platformInvitation"("tokenHash");
CREATE INDEX "platformInvitation_email_idx" ON "platformInvitation"("email");
CREATE INDEX "platformInvitation_expiresAt_idx" ON "platformInvitation"("expiresAt");

-- Negotiated discount recorded by a platform operator, shown to the customer.
ALTER TABLE "subscription" ADD COLUMN "discountPercent" INTEGER,
ADD COLUMN "discountReason" TEXT,
ADD COLUMN "discountEndsAt" TIMESTAMP(3);
