import { describe, expect, it, vi } from "vitest"

import {
  conflictingVerifiedDomain,
  isPublicHttpsUrl,
  isSsoSessionPath,
  requiresSso,
  SSO_MANAGEMENT_PATHS,
  ssoDomainCandidates,
  ssoDomainsOverlap,
  ssoSignOutUserIds,
  type SsoPolicyDb,
} from "./sso"

const organization = { metadata: null, trialEndsAt: null, subscription: null }

function db(options: {
  email?: string | null
  provider?: boolean
  role?: string | null
}): SsoPolicyDb {
  return {
    user: {
      findUnique: vi.fn(async () =>
        options.email === null
          ? null
          : { email: options.email ?? "ada@corp.com" }
      ),
    },
    ssoProvider: {
      findFirst: vi.fn(async () =>
        options.provider === false
          ? null
          : { organizationId: "org_1", organization }
      ),
    },
    member: {
      findFirst: vi.fn(async () =>
        options.role === null ? null : { role: options.role ?? "member" }
      ),
    },
  }
}

function org(sso = true) {
  return {
    resolvePlan: vi.fn(() => "enterprise"),
    entitlementsFor: vi.fn(() => ({ sso })),
    parseRoles: (role: string | null | undefined) =>
      (role ?? "").split(",").filter(Boolean),
  }
}

describe("ssoDomainCandidates", () => {
  it("lists the domain and its parents, never the bare TLD", () => {
    expect(ssoDomainCandidates("a@EU.Corp.com")).toEqual([
      "eu.corp.com",
      "corp.com",
    ])
    expect(ssoDomainCandidates("broken")).toEqual([])
  })
})

describe("isSsoSessionPath", () => {
  it("recognizes the SSO callbacks only", () => {
    expect(isSsoSessionPath("/sso/callback/acme")).toBe(true)
    expect(isSsoSessionPath("/sso/saml2/callback/acme")).toBe(true)
    expect(isSsoSessionPath("/sign-in/email")).toBe(false)
    expect(isSsoSessionPath(undefined)).toBe(false)
  })

  it("only exempts routes whose management calls the before hook refuses", () => {
    // The exemption is safe because everything the plugin exposes under the
    // prefix is either refused over HTTP or a callback. A management path
    // outside the prefix (or an unexpected callback outside it) breaks that.
    for (const path of SSO_MANAGEMENT_PATHS) {
      expect(isSsoSessionPath(path)).toBe(true)
    }
  })
})

describe("ssoDomainsOverlap", () => {
  it("treats a domain and its subdomains as the same audience", () => {
    expect(ssoDomainsOverlap("corp.com", "corp.com")).toBe(true)
    expect(ssoDomainsOverlap("corp.com", "eu.corp.com")).toBe(true)
    expect(ssoDomainsOverlap("eu.corp.com", "corp.com")).toBe(true)
  })

  it("compares whole labels, not string suffixes", () => {
    expect(ssoDomainsOverlap("corp.com", "notcorp.com")).toBe(false)
    expect(ssoDomainsOverlap("corp.com", "corp.co")).toBe(false)
    expect(ssoDomainsOverlap("corp.com", "corp.com.evil.com")).toBe(false)
  })

  it("checks every comma-separated domain of a provider", () => {
    expect(ssoDomainsOverlap("corp.com,acme.io", "acme.io")).toBe(true)
    expect(ssoDomainsOverlap("corp.com,acme.io", "globex.com")).toBe(false)
  })
})

describe("conflictingVerifiedDomain", () => {
  it("names the verified domain that would route the same addresses", () => {
    expect(conflictingVerifiedDomain("eu.corp.com", ["acme.io"])).toBeNull()
    expect(
      conflictingVerifiedDomain("eu.corp.com", ["acme.io", "corp.com"])
    ).toBe("corp.com")
  })
})

describe("ssoSignOutUserIds", () => {
  const parseRoles = (role: string | null | undefined) =>
    (role ?? "").split(",").filter(Boolean)

  it("signs out everyone except owners, once each", () => {
    expect(
      ssoSignOutUserIds(
        [
          { userId: "u1", role: "member" },
          { userId: "u2", role: "admin,owner" },
          { userId: "u3", role: "owner" },
          { userId: "u1", role: "admin" },
        ],
        parseRoles
      )
    ).toEqual(["u1"])
  })
})

describe("requiresSso", () => {
  it("requires SSO for a member on an enforced, verified domain", async () => {
    const policyDb = db({})
    await expect(requiresSso(policyDb, org(), "u1")).resolves.toBe(true)
    expect(policyDb.ssoProvider.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          domain: { in: ["corp.com"] },
          domainVerified: true,
          organization: { ssoEnforced: true },
        },
      })
    )
  })

  it("requires SSO for a non-member on the domain too", async () => {
    await expect(requiresSso(db({ role: null }), org(), "u1")).resolves.toBe(
      true
    )
  })

  it("keeps password sign-in for owners as break-glass", async () => {
    await expect(
      requiresSso(db({ role: "admin,owner" }), org(), "u1")
    ).resolves.toBe(false)
  })

  it("stops enforcing once the organization loses the entitlement", async () => {
    await expect(requiresSso(db({}), org(false), "u1")).resolves.toBe(false)
  })

  it("does nothing without a matching provider or user", async () => {
    await expect(
      requiresSso(db({ provider: false }), org(), "u1")
    ).resolves.toBe(false)
    await expect(requiresSso(db({ email: null }), org(), "u1")).resolves.toBe(
      false
    )
  })
})

describe("isPublicHttpsUrl", () => {
  it("allows only public HTTPS hosts for discovery", () => {
    expect(isPublicHttpsUrl("https://login.example.com/oauth2")).toBe(true)
    expect(isPublicHttpsUrl("http://login.example.com")).toBe(false)
    expect(isPublicHttpsUrl("https://localhost:8443")).toBe(false)
    expect(isPublicHttpsUrl("https://10.0.0.5")).toBe(false)
    expect(isPublicHttpsUrl("https://169.254.169.254/latest")).toBe(false)
    expect(isPublicHttpsUrl("not a url")).toBe(false)
  })
})
