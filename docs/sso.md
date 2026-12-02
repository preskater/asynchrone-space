# Organization SSO

Enterprise organizations can sign their members in through their own SAML or
OIDC identity provider (Okta, Microsoft Entra ID, Google Workspace, …), prove
the email domain they use, and — once proven — require it. The design and the
trade-offs behind it are in [ADR 0044](./adr/0044-organization-sso-with-the-better-auth-plugin.md);
this page is the operational view.

## Where things live

| Piece | Location |
| --- | --- |
| Provider records, OIDC/SAML flows, DNS verification | Better Auth `sso` plugin (`packages/auth/src/create-auth.ts`) |
| Domain/ownership policy and SSO-only enforcement | `packages/auth/src/sso.ts` |
| The only caller of the plugin's management endpoints | `apps/copilot/lib/organization/sso.ts` |
| Server actions and the settings card | `apps/copilot/actions/sso.ts`, `apps/copilot/components/organization/sso-card.tsx` |
| Switch on the organization | `organization.ssoEnforced` |

The plugin's `/sso/register`, `/update-provider`, `/delete-provider`,
`/providers`, `/get-provider`, `/request-domain-verification` and
`/verify-domain` endpoints answer 404 over HTTP. Only `apps/copilot/lib/organization/sso.ts`
calls them, through `auth.api` after checking `organization:update` and the
`sso` entitlement and writing an `organization.sso.*` audit row.

## Setting it up

1. **Save the provider.** Settings → Members → Single sign-on. OIDC issuers are
   discovered server-side from the issuer URL (public HTTPS only) and the
   endpoints are stored with `skipDiscovery`; SAML takes the IdP entry point,
   entity ID and signing certificate. The organization's provider id is
   `org-<organizationId>`, so the callback URLs shown in the card are stable.
2. **Publish the TXT record.** Request a verification value and add
   `_asynchrone-space-verification-org-<organizationId>.<domain>` with that
   value. Until the domain is verified nobody is routed to the provider.
3. **Verify the domain.** The plugin resolves the TXT record and flips
   `domainVerified`. Members whose email is on the domain now sign in through
   the provider and join the organization as `member` on their first SSO
   sign-in (seat limits and the audit row still apply, via the plugin's
   `getRole` callback).
4. **Require it** (optional). Enforcement needs a verified domain and the
   `sso` entitlement.

## One verified domain, one organization

`domainVerified` proves control of the domain; it does not prove exclusivity.
The plugin routes sign-in to whichever provider matches the email domain, and
`requiresSso` picks the provider the same way, so two organizations proving the
same domain would leave both with an arbitrary match — one owner could be
denied password sign-in while the other organization's users were not forced
through SSO.

`apps/copilot/lib/organization/sso.ts` therefore refuses to save or verify a
domain that another organization already verified, comparing whole labels: a
provider for `corp.com` also serves `eu.corp.com` (that is how the plugin routes
and how `ssoDomainCandidates` resolves an email), so `corp.com` and
`eu.corp.com` conflict in either direction. The error code is
`sso_domain_taken`; the other organization's identity is not disclosed.

The rule is enforced in application code because `ssoProvider.domain` is only
indexed — the plugin writes the row itself, so a unique index could not be
maintained through it.

## What enforcement does

`session.create.before` is the one place every sign-in method ends, so SSO-only
is checked once there: a user whose email is on an enforced, verified,
still-entitled domain gets `SSO_REQUIRED`. Exemptions:

- sessions created by an SSO callback (everything under `/sso/` that the
  `before` hook has not already refused as a management call),
- impersonation handoffs,
- owners of that organization, who keep password + 2FA as break-glass so a
  broken identity provider cannot lock everyone out.

Turning enforcement **on** also ends the sessions that were opened with a
password before the switch: every non-owner member of the organization has
their sessions deleted and their OAuth grants (refresh and access tokens)
revoked, the same treatment a role change gets. Owners keep theirs. Domain apps
are bound to the revoked grants, so they drop their local session on the next
refresh; an already-issued access token stays valid for its remaining lifetime
(at most 15 minutes).

Turning enforcement **off**, or losing the `sso` entitlement, never needs the
entitlement: a downgraded organization can always clear its own enforcement.

## Secrets

The OIDC client secret is stored **unencrypted** inside `ssoProvider.oidcConfig`
(and the SAML signing certificate in `samlConfig`) as the plugin writes it. It
is stripped from API responses, but anything that can read the identity
database — a backup, a read-only replica, an operator with `psql` — can read it.
JWKS keys and TOTP secrets are encrypted field by field in this repository; the
plugin's config blobs are not, and encrypting them needs a plugin hook that
does not exist yet.

Practical consequences:

- Treat identity database backups as secret material.
- Rotate the IdP secret from the settings card (leave the field blank to keep
  the stored one) when access to a backup or replica was possible.
- Prefer a client certificate or private key JWT at the IdP if it is offered.

## Not supported yet

SCIM provisioning, group-to-role mapping and IdP-initiated logout are out of
scope for this iteration; see ADR 0044.
