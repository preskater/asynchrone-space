import { redirect } from "next/navigation"

import { ChangePasswordForm } from "@/components/change-password-form"
import { requirePlatformContext } from "@/lib/platform/guard"

export const metadata = { title: "Choose a new password" }

/**
 * First-login step for a seeded or invited operator. The guard sends every
 * other page here while `mustChangePassword` is set.
 */
export default async function ChangePasswordPage() {
  const context = await requirePlatformContext({
    allowPasswordChangeRequired: true,
    allowUnverifiedTwoFactor: true,
  })

  if (!context.mustChangePassword) {
    redirect(context.twoFactorEnabled ? "/overview" : "/setup-2fa")
  }

  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/30 p-6">
      <div className="w-full max-w-sm space-y-5">
        <div className="space-y-1 text-center">
          <p className="text-xs font-medium tracking-[0.2em] text-muted-foreground uppercase">
            Asynchrone Space
          </p>
          <h1 className="text-2xl font-semibold">Control Tower</h1>
        </div>
        <ChangePasswordForm email={context.userEmail} />
      </div>
    </main>
  )
}
