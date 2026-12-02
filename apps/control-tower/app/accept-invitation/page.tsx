import { headers } from "next/headers"

import { prisma } from "@workspace/db"

import { AcceptInvitationForm } from "@/components/accept-invitation-form"
import { auth } from "@/lib/auth"
import {
  describeInvitationToken,
  invitationProblem,
} from "@/lib/platform/invitations"

export const metadata = { title: "Accept invitation" }

/**
 * Landing page of an invitation link. Public: the token is the credential.
 * What the form offers depends on whether the visitor is signed in and whether
 * the invited address already has an account.
 */
export default async function AcceptInvitationPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>
}) {
  const token = (await searchParams).token ?? ""
  const lookup = await describeInvitationToken(token)

  const session = await auth.api.getSession({ headers: await headers() })
  const accountExists = lookup
    ? Boolean(
        await prisma.user.findUnique({
          where: { email: lookup.email },
          select: { id: true },
        })
      )
    : false
  const signedInEmail = session?.user.email ?? null

  const unavailable =
    !lookup || lookup.state !== "pending"
      ? lookup
        ? invitationProblem(lookup.state)
        : "This invitation link is not valid."
      : null

  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/30 p-6">
      <div className="w-full max-w-lg space-y-5">
        <div className="space-y-1 text-center">
          <p className="text-xs font-medium tracking-[0.2em] text-muted-foreground uppercase">
            Asynchrone Space
          </p>
          <h1 className="text-2xl font-semibold">Control Tower</h1>
        </div>

        {unavailable || !lookup ? (
          <div className="rounded-xl border bg-card p-6 text-center text-sm">
            <p className="font-medium">Invitation unavailable</p>
            <p className="text-muted-foreground">{unavailable}</p>
          </div>
        ) : (
          <AcceptInvitationForm
            token={token}
            email={lookup.email}
            role={lookup.role}
            expiresAt={lookup.expiresAt.toISOString()}
            accountExists={accountExists}
            signedInEmail={signedInEmail}
          />
        )}
      </div>
    </main>
  )
}
