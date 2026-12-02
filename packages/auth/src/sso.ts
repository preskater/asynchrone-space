import { isPublicRoutableHost } from "@better-auth/core/utils/host"
import { discoverOIDCConfig } from "@better-auth/sso"

/**
 * Organization SSO policy (#93, ADR 0044).
 *
 * The Better Auth `sso` plugin owns provider records, the OIDC/SAML flows and
 * DNS domain verification. This module adds what the plugin leaves to the
 * application: which management endpoints stay server-only, and whether a user
 * must sign in through their organization's identity provider.
 */

/**
 * Provider management endpoints. They are called only from Copilot's server
 * actions (entitlement, capability and audit checks); a direct HTTP call to
 * `/api/auth/sso/*` is refused.
 */
export const SSO_MANAGEMENT_PATHS: ReadonlySet<string> = new Set([
  "/sso/register",
  "/sso/update-provider",
  "/sso/delete-provider",
  "/sso/get-provider",
  "/sso/providers",
  "/sso/request-domain-verification",
  "/sso/verify-domain",
])

/** Must match `tokenPrefix` in `createAuth`'s `sso()` options. */
export const SSO_DOMAIN_TOKEN_PREFIX = "asynchrone-space-verification"

/** The DNS TXT record name the plugin resolves for a provider's domain. */
export function ssoVerificationIdentifier(providerId: string): string {
  return `_${SSO_DOMAIN_TOKEN_PREFIX}-${providerId}`
}

/**
 * Only public HTTPS hosts may be fetched during OIDC discovery: the issuer is
 * typed by a customer, so a private address would be a server-side request
 * forgery into our network.
 */
export function isPublicHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === "https:" && isPublicRoutableHost(parsed.hostname)
  } catch {
    return false
  }
}

/**
 * Resolve a customer's OIDC endpoints from its issuer. The plugin's own
 * discovery only accepts Better Auth `trustedOrigins`, which must stay limited
 * to our apps, so the provider is registered with these endpoints and
 * `skipDiscovery` instead.
 */
export function discoverIdentityProvider(issuer: string) {
  return discoverOIDCConfig({ issuer, isTrustedOrigin: isPublicHttpsUrl })
}

/** Every `sso` plugin route, callbacks and management calls alike. */
export const SSO_ROUTE_PREFIX = "/sso/"

/**
 * A session created by the SSO callbacks (OIDC or SAML). Management calls
 * ({@link SSO_MANAGEMENT_PATHS}) are refused by the `before` hook and never
 * reach session creation, which is why the whole prefix may skip SSO-only
 * enforcement: what is left under it are provider callbacks.
 */
export function isSsoSessionPath(path: string | undefined): boolean {
  return path?.startsWith(SSO_ROUTE_PREFIX) ?? false
}

/**
 * The email's domain and each parent domain, matching the plugin's rule that
 * a provider for `example.com` also covers `eu.example.com`.
 */
export function ssoDomainCandidates(email: string): string[] {
  const domain = email.split("@")[1]?.trim().toLowerCase()
  if (!domain) return []
  const labels = domain.split(".")
  return labels.slice(0, -1).map((_, index) => labels.slice(index).join("."))
}

/** A provider may list several comma-separated domains. */
function providerDomains(value: string): string[] {
  return value
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean)
}

function coversDomain(parent: string, child: string): boolean {
  return child === parent || child.endsWith(`.${parent}`)
}

/**
 * Whether two provider domains route the same email addresses: they are equal,
 * or one is a parent of the other (a provider for `corp.com` also serves
 * `eu.corp.com`, see {@link ssoDomainCandidates}).
 */
export function ssoDomainsOverlap(a: string, b: string): boolean {
  return providerDomains(a).some((left) =>
    providerDomains(b).some(
      (right) => coversDomain(left, right) || coversDomain(right, left)
    )
  )
}

/**
 * The verified domain that would route the same addresses as `domain`.
 *
 * A verified domain must belong to exactly one organization: the plugin's
 * sign-in routing and {@link requiresSso} both resolve a provider by domain,
 * so two organizations proving it would leave both with an arbitrary match.
 */
export function conflictingVerifiedDomain(
  domain: string,
  verifiedDomains: readonly string[]
): string | null {
  return (
    verifiedDomains.find((other) => ssoDomainsOverlap(domain, other)) ?? null
  )
}

/**
 * Members who must lose their existing sessions when an organization turns
 * SSO-only on: everyone except owners, whose password plus 2FA stays the
 * break-glass path if the identity provider is unavailable.
 */
export function ssoSignOutUserIds(
  members: readonly { userId: string; role: string }[],
  parseRoles: (role: string | null | undefined) => readonly string[]
): string[] {
  const userIds = members
    .filter((member) => !parseRoles(member.role).includes("owner"))
    .map((member) => member.userId)
  return [...new Set(userIds)]
}

export interface SsoPolicyOrganization {
  metadata: string | null
  trialEndsAt: Date | null
  subscription: { plan: string } | null
}

export interface SsoPolicyDb {
  user: {
    findUnique(args: {
      where: { id: string }
      select: { email: true }
    }): Promise<{ email: string } | null>
  }
  ssoProvider: {
    findFirst(args: unknown): Promise<{
      organizationId: string | null
      organization: SsoPolicyOrganization | null
    } | null>
  }
  member: {
    findFirst(args: {
      where: { organizationId: string; userId: string }
      select: { role: true }
    }): Promise<{ role: string } | null>
  }
}

export interface SsoPolicyOrg {
  resolvePlan: (source: SsoPolicyOrganization) => unknown
  entitlementsFor: (plan: any) => { sso: boolean }
  parseRoles: (role: string | null | undefined) => string[]
}

/**
 * Whether this user must sign in through SSO: their email is on a verified
 * domain of an organization that enforces SSO and is still entitled to it.
 * Owners of that organization keep password + 2FA as break-glass, so a broken
 * identity provider cannot lock everyone out.
 */
export async function requiresSso(
  db: SsoPolicyDb,
  org: SsoPolicyOrg,
  userId: string
): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true },
  })
  const domains = user ? ssoDomainCandidates(user.email) : []
  if (domains.length === 0) return false

  const provider = await db.ssoProvider.findFirst({
    where: {
      domain: { in: domains },
      domainVerified: true,
      organization: { ssoEnforced: true },
    },
    select: {
      organizationId: true,
      organization: {
        select: {
          metadata: true,
          trialEndsAt: true,
          subscription: { select: { plan: true } },
        },
      },
    },
  })
  if (!provider?.organizationId || !provider.organization) return false
  if (!org.entitlementsFor(org.resolvePlan(provider.organization)).sso) {
    return false
  }

  const member = await db.member.findFirst({
    where: { organizationId: provider.organizationId, userId },
    select: { role: true },
  })
  return !(member && org.parseRoles(member.role).includes("owner"))
}
