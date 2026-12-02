import "dotenv/config"

import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

import { auth } from "../lib/auth"
import { prisma } from "../lib/prisma"
import {
  buildOAuthClientManifest,
  type OAuthClientManifestEntry,
} from "../lib/oauth/clients"

/**
 * Provision first-party OAuth clients.
 *
 * Dry run (default):
 *   npm run oauth:clients --workspace=copilot
 *
 * Apply (requires an admin session cookie):
 *   OAUTH_ADMIN_COOKIE="better-auth.session_token=..." \
 *   BETTER_AUTH_URL="https://copilot.asynchrone.space" \
 *   npm run oauth:clients --workspace=copilot -- --apply --write-env apps/copilot/.env.oauth
 *
 * Rotate every client secret:
 *   ... -- --apply --rotate --write-env apps/copilot/.env.oauth
 *
 * The admin cookie belongs to a `platform_admin` session. The admin client
 * endpoints are SERVER_ONLY in Better Auth, so this script calls `auth.api`
 * in-process instead of HTTP (the `/api/auth/admin/oauth2/*` URLs are 404 by
 * design). Updating an existing client requires that session to own it, i.e.
 * to have created it; otherwise the plugin only permits changing
 * `client_credentials_scopes`. Local `http://localhost` redirect URIs are
 * rejected for web clients, so provision local clients with the app e2e
 * bootstraps instead.
 *
 * Secrets are printed once or written to the opt-in env file; they are never
 * committed (`.env*` is gitignored).
 */

interface Args {
  apply: boolean
  rotate: boolean
  writeEnv: string | null
  only: Set<string> | null
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    apply: false,
    rotate: false,
    writeEnv: null,
    only: null,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--apply") args.apply = true
    else if (arg === "--rotate") args.rotate = true
    else if (arg === "--write-env") args.writeEnv = argv[++i] ?? null
    else if (arg === "--only") {
      args.only = new Set((argv[++i] ?? "").split(",").filter(Boolean))
    }
  }
  return args
}

function cookie(): string {
  const value = process.env.OAUTH_ADMIN_COOKIE
  if (!value) {
    throw new Error(
      "OAUTH_ADMIN_COOKIE is required for --apply. Use the Cookie header of a platform_admin session."
    )
  }
  return value
}

/** Better Auth throws `APIError { body, status }`; surface its description. */
function describeError(error: unknown): string {
  if (error && typeof error === "object") {
    const body = (
      error as { body?: { error_description?: string; message?: string } }
    ).body
    const message = (error as { message?: string }).message
    const status =
      (error as { statusCode?: number; status?: string }).statusCode ??
      (error as { status?: string }).status
    const detail = body?.error_description ?? body?.message ?? message
    return detail || (status ? String(status) : String(error))
  }
  return String(error)
}

function createBody(entry: OAuthClientManifestEntry) {
  const body: Record<string, unknown> = {
    client_name: entry.clientName,
    grant_types: entry.grantTypes,
    token_endpoint_auth_method: entry.tokenEndpointAuthMethod,
    application_type: entry.applicationType,
    client_secret_expires_at: 0,
    skip_consent: entry.skipConsent,
    enable_end_session: entry.enableEndSession,
    backchannel_logout_session_required: entry.backchannelLogoutSessionRequired,
    client_credentials_scopes: entry.clientCredentialsScopes,
    resources: entry.resources,
  }
  if (entry.redirectUris.length) body.redirect_uris = entry.redirectUris
  if (entry.postLogoutRedirectUris.length) {
    body.post_logout_redirect_uris = entry.postLogoutRedirectUris
  }
  if (entry.backchannelLogoutUri) {
    body.backchannel_logout_uri = entry.backchannelLogoutUri
  }
  if (entry.scopes.length) body.scope = entry.scopes.join(" ")
  return body
}

function updateBody(entry: OAuthClientManifestEntry) {
  const body = createBody(entry)
  delete body.resources
  delete body.client_secret_expires_at
  return { client_id: entry.clientId, update: body }
}

function upsertEnvFile(path: string, values: Record<string, string>): void {
  let content = ""
  try {
    content = readFileSync(path, "utf8")
  } catch {
    content = ""
  }
  const lines = content.split("\n")
  const keys = new Set(Object.keys(values))
  const next = lines.filter(
    (line) => ![...keys].some((key) => line.startsWith(`${key}=`))
  )
  for (const [key, value] of Object.entries(values)) {
    next.push(`${key}=${value}`)
  }
  writeFileSync(path, next.filter(Boolean).join("\n") + "\n", { mode: 0o600 })
}

function printPlan(entries: OAuthClientManifestEntry[]): void {
  for (const entry of entries) {
    console.log(
      [
        entry.clientId,
        entry.grantTypes.join(","),
        entry.resources.join(","),
        entry.clientCredentialsScopes.join(","),
      ].join("  ")
    )
  }
}

async function applyClient(
  entry: OAuthClientManifestEntry,
  rotate: boolean
): Promise<Record<string, string>> {
  const values: Record<string, string> = { [entry.clientIdEnv]: entry.clientId }
  const headers = new Headers({ cookie: cookie() })
  const existing = await prisma.oauthClient.findUnique({
    where: { clientId: entry.clientId },
    select: { clientId: true },
  })

  if (!existing) {
    const created = (await auth.api.adminCreateOAuthClient({
      body: createBody(entry) as never,
      headers,
    })) as { client_secret?: string }
    if (!created.client_secret) {
      throw new Error(`${entry.clientId}: create returned no client secret`)
    }
    values[entry.clientSecretEnv] = created.client_secret
    console.log(`created ${entry.clientId}`)
    return values
  }

  await auth.api.adminUpdateOAuthClient({
    body: updateBody(entry) as never,
    headers,
  })
  const links = await prisma.oauthClientResource.findMany({
    where: { clientId: entry.clientId },
    select: { resourceId: true },
  })
  const linked = new Set(links.map((link) => link.resourceId))
  for (const resource of entry.resources) {
    if (linked.has(resource)) continue
    await auth.api.adminLinkClientResource({
      params: { identifier: resource, client_id: entry.clientId },
      headers,
    })
  }
  console.log(`updated ${entry.clientId}`)

  if (rotate) {
    const rotated = (await auth.api.rotateClientSecret({
      body: { client_id: entry.clientId },
      headers,
    })) as { client_secret?: string }
    if (!rotated.client_secret) {
      throw new Error(`${entry.clientId}: rotation returned no client secret`)
    }
    values[entry.clientSecretEnv] = rotated.client_secret
    console.log(`rotated ${entry.clientId}`)
  }
  return values
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  const entries = buildOAuthClientManifest().filter(
    (entry) => !args.only || args.only.has(entry.key)
  )

  if (!args.apply) {
    console.log("OAuth client manifest (dry run; no secrets):")
    printPlan(entries)
    console.log(
      "\nRun with -- --apply --write-env <path> to create/update clients."
    )
    return
  }

  const values: Record<string, string> = {}
  for (const entry of entries) {
    Object.assign(values, await applyClient(entry, args.rotate))
  }

  if (args.writeEnv) {
    const path = resolve(args.writeEnv)
    upsertEnvFile(path, values)
    console.log(
      `\nWrote ${Object.keys(values).length} values to ${path} (mode 600).`
    )
  } else {
    console.warn(
      "\nNo --write-env path supplied. Treat the following as one-time secrets:"
    )
    for (const [key, value] of Object.entries(values)) {
      console.log(`${key}=${value}`)
    }
  }
}

main()
  .catch((error) => {
    console.error(describeError(error))
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
