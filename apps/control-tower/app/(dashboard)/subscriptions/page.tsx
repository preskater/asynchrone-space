import Link from "next/link"

import { prisma, type Prisma } from "@workspace/db"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { PageHeader } from "@/components/page-header"
import { Pagination } from "@/components/pagination"
import { StatCard } from "@/components/stat-card"
import { formatDate, formatNumber } from "@/lib/platform/format"
import {
  PAGE_SIZE,
  readPage,
  readString,
  type SearchParams,
} from "@/lib/platform/params"
import { requirePlatformContext } from "@/lib/platform/guard"

export const metadata = { title: "Subscriptions" }

const PLANS = ["free", "team", "enterprise"] as const
const STATUSES = [
  "active",
  "trialing",
  "past_due",
  "inactive",
  "canceled",
  "unpaid",
] as const

const STATUS_VARIANT: Record<
  string,
  "default" | "secondary" | "outline" | "destructive"
> = {
  active: "default",
  trialing: "secondary",
  past_due: "destructive",
  unpaid: "destructive",
}

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  await requirePlatformContext()

  const params = await searchParams
  const query = readString(params, "q").trim()
  const plan = readString(params, "plan")
  const status = readString(params, "status")
  const page = readPage(params)

  const where: Prisma.SubscriptionWhereInput = {
    ...(plan ? { plan } : {}),
    ...(status ? { status } : {}),
    ...(query
      ? {
          organization: {
            is: { name: { contains: query, mode: "insensitive" } },
          },
        }
      : {}),
  }

  const now = new Date()
  const [total, subscriptions, activeCount, pastDueCount, discountedCount] =
    await Promise.all([
      prisma.subscription.count({ where }),
      prisma.subscription.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          plan: true,
          status: true,
          provider: true,
          billingInterval: true,
          currentPeriodEnd: true,
          cancelAtPeriodEnd: true,
          trialEndsAt: true,
          manualOverride: true,
          discountPercent: true,
          discountReason: true,
          discountEndsAt: true,
          updatedAt: true,
          organization: { select: { id: true, name: true, slug: true } },
        },
      }),
      prisma.subscription.count({
        where: { status: { in: ["active", "trialing"] } },
      }),
      prisma.subscription.count({ where: { status: "past_due" } }),
      prisma.subscription.count({
        where: {
          discountPercent: { not: null },
          OR: [{ discountEndsAt: null }, { discountEndsAt: { gt: now } }],
        },
      }),
    ])

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-5">
      <PageHeader
        title="Subscriptions"
        description="Every billing record. Open an organization to change its plan, record a discount or extend a trial."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Active or trialing"
          value={formatNumber(activeCount)}
        />
        <StatCard label="Past due" value={formatNumber(pastDueCount)} />
        <StatCard
          label="With a discount"
          value={formatNumber(discountedCount)}
        />
      </div>

      <form method="get" className="flex flex-wrap items-center gap-2">
        <Input
          name="q"
          defaultValue={query}
          placeholder="Search organization…"
          className="max-w-xs"
        />
        <select
          name="plan"
          defaultValue={plan}
          className="h-9 rounded-md border bg-transparent px-2 text-sm"
          aria-label="Plan"
        >
          <option value="">All plans</option>
          {PLANS.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <select
          name="status"
          defaultValue={status}
          className="h-9 rounded-md border bg-transparent px-2 text-sm"
          aria-label="Status"
        >
          <option value="">All statuses</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline">
          Filter
        </Button>
        {query || plan || status ? (
          <Button
            variant="ghost"
            nativeButton={false}
            render={<Link href="/subscriptions" />}
          >
            Clear
          </Button>
        ) : null}
      </form>

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Organization</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Provider</TableHead>
              <TableHead>Renewal</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead className="text-end">Updated</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {subscriptions.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground">
                  No subscription matches these filters.
                </TableCell>
              </TableRow>
            ) : (
              subscriptions.map((subscription) => {
                const renewal = subscription.cancelAtPeriodEnd
                  ? `cancels ${formatDate(subscription.currentPeriodEnd)}`
                  : subscription.trialEndsAt
                    ? `trial ends ${formatDate(subscription.trialEndsAt)}`
                    : subscription.currentPeriodEnd
                      ? `renews ${formatDate(subscription.currentPeriodEnd)}`
                      : "—"
                const discountActive =
                  subscription.discountPercent !== null &&
                  (!subscription.discountEndsAt ||
                    subscription.discountEndsAt > now)

                return (
                  <TableRow key={subscription.id}>
                    <TableCell>
                      <Link
                        href={`/organizations/${subscription.organization.id}`}
                        className="flex flex-col hover:underline"
                      >
                        <span className="font-medium">
                          {subscription.organization.name}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {subscription.organization.slug}
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          subscription.plan === "free" ? "outline" : "default"
                        }
                      >
                        {subscription.plan}
                      </Badge>
                      {subscription.manualOverride ? (
                        <Badge variant="outline" className="ml-1">
                          manual
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          STATUS_VARIANT[subscription.status] ?? "outline"
                        }
                      >
                        {subscription.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {subscription.provider}
                      {subscription.billingInterval
                        ? ` · ${subscription.billingInterval}`
                        : ""}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {renewal}
                    </TableCell>
                    <TableCell>
                      {discountActive ? (
                        <span className="text-sm">
                          {subscription.discountPercent}%
                          {subscription.discountEndsAt ? (
                            <span className="text-xs text-muted-foreground">
                              {" "}
                              until {formatDate(subscription.discountEndsAt)}
                            </span>
                          ) : null}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-end text-muted-foreground">
                      {formatDate(subscription.updatedAt)}
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>

      <Pagination
        basePath="/subscriptions"
        page={page}
        pageCount={pageCount}
        query={{
          ...(query ? { q: query } : {}),
          ...(plan ? { plan } : {}),
          ...(status ? { status } : {}),
        }}
        total={total}
      />
    </div>
  )
}
