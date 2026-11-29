import { notFound } from "next/navigation"
import { requirePermission } from "@/lib/permissions/guard"
import { canViewClient } from "@/lib/permissions/client-scope"
import {
  getLatest,
  getReadinessTrend,
  listByUser as listReadiness,
} from "@/lib/db/daily-readiness"
import { listByUser, getActive } from "@/lib/db/injuries"
import { getPRsByUser, listByUser as listTests } from "@/lib/db/performance-tests"
import { listByUser as listTrainingSessions } from "@/lib/db/training-sessions"
import { getOpenByUser } from "@/lib/db/risk-flags"
import { listByUser as listGoals } from "@/lib/db/athlete-goals"
import {
  dailyLoads,
  acuteLoad,
  chronicLoad,
  acwr,
  rollingAverage,
} from "@/lib/coach-intel/load"
import { weeklyStats } from "@/lib/coach-intel/monotony"
import { weekOverWeek } from "@/lib/coach-intel/week-over-week"
import { ACUTE_WINDOW_DAYS, CHRONIC_WINDOW_DAYS } from "@/lib/coach-intel/thresholds"
import { computeBadges } from "@/lib/badges"
import { AthletePerformanceHub } from "@/components/admin/performance/athlete-performance-hub"
import QRCode from "qrcode"
import { getUserById } from "@/lib/db/users"
import { getProfileByUserId } from "@/lib/db/client-profiles"
import { signAthleteProfileToken } from "@/lib/profile-share/token"
import { computeAge } from "@/lib/profile-share/data"
import { listStandards } from "@/lib/db/performance-standards"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { standardNumbers } from "@/lib/coach-intel/test-normalization"
import { getConnection, getLink } from "@/lib/db/output-sports"
import { getClientQuizResult } from "@/lib/quizzes/client-result"
import type { OutputPanelState } from "@/components/admin/performance/output-athlete-panel"

function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z")
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export default async function AdminPerformanceHubPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ tab?: string }>
}) {
  const session = await requirePermission("clients")
  const { id } = await params
  // An unassigned client gets the same 404 as a missing one (see clients/[id]/page.tsx).
  const visible = await canViewClient(
    { id: session.user.id, role: session.user.role, permissions: session.user.permissions ?? {} },
    id,
  )
  if (!visible) notFound()
  const { tab = "overview" } = await searchParams

  // Public test-report link for the preview panel. Mirrors the report's own
  // gate — an active client — so the preview is never offered for someone whose
  // report would 404. Relative URL: the iframe is same-origin, and the Copy
  // button needs an absolute one.
  const reportClient = await getUserById(id).catch(() => null)
  const eligible = reportClient?.role === "client" && reportClient?.status === "active"
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? "https://www.darrenjpaul.com"
  const reportUrl = eligible ? `${origin}/athlete/${signAthleteProfileToken(id)}` : null
  const clientName = reportClient
    ? `${reportClient.first_name ?? ""} ${reportClient.last_name ?? ""}`.trim() || reportClient.email
    : ""
  // The report's share dialog (QR, link, cover photo) lives here, next to the results. A QR
  // failure only drops the dialog.
  const tenant = resolveAdminTenant()
  const [reportQr, clientProfile, standards, output, selfAssessment] = await Promise.all([
    reportUrl ? QRCode.toDataURL(reportUrl, { width: 320, margin: 1 }).catch(() => null) : Promise.resolve(null),
    getProfileByUserId(id).catch(() => null),
    // The coach's own Trained / Elite standards for the radar. A failed read falls back to the built-in ones.
    tenant
      .then((t) => listStandards(t.businessId))
      .catch((err) => {
        console.error("[performance] performance standards read failed:", err)
        return []
      }),
    // Output Sports link state for the Tests tab. A failed read only hides that panel.
    tenant
      .then(async (t): Promise<OutputPanelState> => {
        const [connection, link] = await Promise.all([getConnection(t.businessId), getLink(t.businessId, id)])
        return { connected: !!connection, connectionError: connection?.last_error ?? null, link }
      })
      .catch((err) => {
        console.error("[performance] Output Sports read failed:", err)
        return null
      }),
    // The client's own website quiz result, the one AI Generate uses. Undefined on a failed read hides the card,
    // where null would wrongly say "none yet".
    tenant
      .then((t) => getClientQuizResult(t.businessId, id))
      .catch((err) => {
        console.error("[performance] self-assessment read failed:", err)
        return undefined
      }),
  ])

  const today = new Date().toISOString().slice(0, 10)
  const from = addDays(today, -(CHRONIC_WINDOW_DAYS + 7))

  const [
    latestReadiness,
    trend,
    allInjuries,
    activeInjuries,
    prs,
    recentTests,
    fullTests,
    trainingSessions,
    openFlags,
    goals,
    allReadiness,
  ] = await Promise.all([
    getLatest(id),
    getReadinessTrend(id, 30),
    listByUser(id),
    getActive(id),
    getPRsByUser(id),
    listTests(id).then((t) => t.slice(0, 10)),
    listTests(id),
    listTrainingSessions(id, { from, to: today }),
    getOpenByUser(id),
    listGoals(id),
    listReadiness(id, { from, to: today }),
  ])

  const daily = dailyLoads(trainingSessions, from, today)
  const acute = rollingAverage(daily, ACUTE_WINDOW_DAYS)
  const chronic = rollingAverage(daily, CHRONIC_WINDOW_DAYS)
  const currentWeekStart = addDays(today, -6)
  const week = weeklyStats(daily, currentWeekStart)
  const wow = weekOverWeek(daily, currentWeekStart)

  const visibleFrom = addDays(today, -29)
  const trimDaily = daily.filter((d) => d.date >= visibleFrom)
  const trimAcute = acute.filter((d) => d.date >= visibleFrom)
  const trimChronic = chronic.filter((d) => d.date >= visibleFrom)

  const badges = computeBadges({
    asOf: today,
    dailyLoads: daily,
    tests: fullTests,
    readiness: allReadiness,
    monthlyCompliancePct: null,
  })

  return (
    <AthletePerformanceHub
      clientUserId={id}
      tab={tab}
      reportUrl={reportUrl}
      clientName={clientName}
      output={output}
      selfAssessment={selfAssessment}
      share={
        reportUrl && reportQr
          ? {
              qrDataUrl: reportQr,
              profileUrl: reportUrl,
              reportPhotoUrl: clientProfile?.report_photo_url ?? null,
              testCount: fullTests.length,
            }
          : null
      }
      latestReadiness={latestReadiness}
      readinessTrend={trend}
      activeInjuries={activeInjuries}
      allInjuries={allInjuries}
      prs={prs}
      recentTests={recentTests}
      coachIntel={{
        acuteLoad: Math.round(acuteLoad(daily, today)),
        chronicLoad: Math.round(chronicLoad(daily, today)),
        acwr: acwr(daily, today),
        weeklyTotal: week.totalLoad,
        monotony: week.monotony,
        strain: week.strain,
        weekOverWeek: wow,
        dailyLoadSeries: trimDaily,
        acuteSeries: trimAcute,
        chronicSeries: trimChronic,
        openFlags,
      }}
      profile={{
        tests: fullTests,
        sessions: trainingSessions,
        goals,
        badges,
        standards: standardNumbers(standards),
        age: computeAge(clientProfile?.date_of_birth ?? null),
      }}
    />
  )
}
