import { prisma } from "@workspace/db"
import { Badge } from "@workspace/ui/components/badge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { InviteAdminForm } from "@/components/invite-admin-form"
import { PageHeader } from "@/components/page-header"
import { RevokeInvitationButton } from "@/components/revoke-invitation-button"
import { formatDate, formatRelative } from "@/lib/platform/format"
import { requirePlatformContext } from "@/lib/platform/guard"
import { invitationState } from "@/lib/platform/invitations"

export const metadata = { title: "Invitations" }

const STATE_VARIANT = {
  pending: "default",
  accepted: "secondary",
  revoked: "outline",
  expired: "outline",
} as const

export default async function InvitationsPage() {
  const context = await requirePlatformContext()

  const invitations = await prisma.platformInvitation.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      email: true,
      role: true,
      invitedByEmail: true,
      acceptedAt: true,
      revokedAt: true,
      expiresAt: true,
      createdAt: true,
    },
  })

  return (
    <div className="space-y-5">
      <PageHeader
        title="Invitations"
        description="Anyone with a platform role can be invited by link. Links are single use, bound to the address and expire after 7 days."
      />

      {context.role === "platform_admin" ? (
        <InviteAdminForm />
      ) : (
        <p className="rounded-xl border bg-muted/40 p-4 text-sm text-muted-foreground">
          Only platform admins can create or revoke invitations.
        </p>
      )}

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Invited by</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Expires</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {invitations.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground">
                  No invitation yet.
                </TableCell>
              </TableRow>
            ) : (
              invitations.map((invitation) => {
                const state = invitationState(invitation)
                return (
                  <TableRow key={invitation.id}>
                    <TableCell className="font-medium">
                      {invitation.email}
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">
                        {invitation.role === "platform_admin"
                          ? "admin"
                          : "support"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATE_VARIANT[state]}>{state}</Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {invitation.invitedByEmail}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatRelative(invitation.createdAt)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(invitation.expiresAt)}
                    </TableCell>
                    <TableCell className="text-end">
                      {context.role === "platform_admin" &&
                      state === "pending" ? (
                        <RevokeInvitationButton id={invitation.id} />
                      ) : null}
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
