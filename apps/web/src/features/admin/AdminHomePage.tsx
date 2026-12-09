import { ProfileAvatar } from "../profile/ProfileAvatar";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { trainingApi } from "../../api/training";
import type { EngagementRow } from "../../api/types";
import { useAuth } from "../../auth/AuthContext";
import { AppIcon } from "../../components/AppIcon";
import type { IconName } from "../../components/AppIcon";
import { Badge, Button, LinkButton, Notice, PageHeader, Panel, Select } from "../../components/ui";
import { SeasonStatusBadge } from "./SeasonStatusBadge";

const startOfLocalDayMs = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Phone progress-row caption: the student's streak and last practice,
 *  joined from the engagement payload this page already fetches. Returns
 *  null when the student has no engagement row, so the line drops out. */
function progressActivity(row: EngagementRow | undefined): string | null {
  if (!row) return null;
  if (!row.lastActiveAtUtc) return "No practice yet";
  const days = Math.floor((Date.now() - Date.parse(row.lastActiveAtUtc)) / 86400000);
  const when = days <= 0 ? "practiced today" : days === 1 ? "practiced yesterday" : `practiced ${days} days ago`;
  return `Streak ${row.streak} · ${when}`;
}

type AttentionItem = { key: string; icon: IconName; text: string; /** Deep link to the Students view already filtered to this item's students. */ to?: string };

export function AdminHomePage() {
  const { me } = useAuth();
  const [selectedId, setSelectedId] = useState("");
  const [insightFilter, setInsightFilter] = useState<"needs-help" | "ready" | "all">("needs-help");
  const orgId = me?.organizationId ?? "";
  const seasons = useQuery({ queryKey: ["seasons", orgId], queryFn: () => api.seasons(orgId), enabled: !!orgId });
  const selected = seasons.data?.find((s) => s.id === selectedId) ?? seasons.data?.find((s) => s.status === "Active") ?? seasons.data?.[0];
  const coverage = useQuery({ queryKey: ["coverage", orgId, selected?.id], queryFn: () => api.coverage(orgId, selected!.id), enabled: !!orgId && !!selected });
  const rows = coverage.data?.students ?? [];
  const studentCount = new Set(rows.map((s) => s.studentUserId)).size;
  const reviewStudentIds = new Set(rows.filter((s) => s.reviewDueCount > 0).map((s) => s.studentUserId));
  const notStartedStudentIds = new Set(rows.filter((s) => s.attemptCount === 0).map((s) => s.studentUserId));
  const seasonStudentIds = new Set(rows.map((s) => s.studentUserId));
  const engagement = useQuery({
    queryKey: ["engagement", orgId],
    queryFn: () => api.engagement(orgId),
    enabled: !!orgId && rows.length > 0,
    staleTime: 30_000,
  });
  const insights = useQuery({ queryKey: ["coach-insights", orgId], queryFn: () => api.coachInsights(orgId), enabled: !!orgId, staleTime: 30_000 });
  const insightRows = insights.data ?? [];
  const visibleInsights = insightRows.filter((row) => insightFilter === "all" || row.status === insightFilter);
  const seasonEngagement = (engagement.data ?? []).filter((row) => seasonStudentIds.has(row.studentId));
  const idleStudents = seasonEngagement.filter((row) => row.practiceDaysThisWeek === 0);
  const todayStartMs = startOfLocalDayMs();
  // Compare the UTC activity timestamp against the coach's local day start:
  // a UTC-date prefix would be off by one near local midnight.
  const practicedToday = seasonEngagement.filter((row) => row.lastActiveAtUtc != null && Date.parse(row.lastActiveAtUtc) >= todayStartMs).length;
  const practicedThisWeek = seasonEngagement.filter((row) => row.practiceDaysThisWeek > 0).length;
  const training = useQuery({ queryKey: ["coach-training", orgId, me?.userId], queryFn: () => trainingApi.today(), enabled: !!me, staleTime: 60_000 });
  const myStreak = training.data?.streak;
  const myXp = training.data?.xp;
  // Missing pbeEnabled means Memory everywhere else in the app
  // (server treats only pbeEnabled === true as PBE), so no-season and
  // no-flag both fall through to "Memory" here.
  const formatName = selected?.pbeEnabled ? "PBE" : "Memory";

  const attention: AttentionItem[] = [];
  if (reviewStudentIds.size) attention.push({ key: "review", icon: "review", text: `${reviewStudentIds.size} of ${studentCount} ${studentCount === 1 ? "student has" : "students have"} passages due for review.`, to: `/admin/students?filter=review&seasonId=${selected?.id ?? ""}` });
  if (idleStudents.length) attention.push({ key: "idle", icon: "users", text: `${idleStudents.length} ${idleStudents.length === 1 ? "student hasn't" : "students haven't"} practiced this week.`, to: "/admin#coach-insights" });
  if (notStartedStudentIds.size) attention.push({ key: "not-started", icon: "flag", text: `${notStartedStudentIds.size} ${notStartedStudentIds.size === 1 ? "student hasn't" : "students haven't"} started the assigned passage yet.`, to: `/admin/students?filter=not-started&seasonId=${selected?.id ?? ""}` });

  return <div className="training-page">
    <PageHeader title="Season overview" description={`Manage your ${formatName} season and see which students need practice.`} action={<LinkButton data-testid="create-season" to="/admin/seasons/new">Create season</LinkButton>} />
    {seasons.isPending ? <Notice>Loading seasons…</Notice> : seasons.isError ? <Notice tone="danger"><p>Seasons could not load.</p><Button variant="secondary" onClick={() => void seasons.refetch()}>Try again</Button></Notice> : !selected ? <Panel className="training-empty"><h2>Your team’s season</h2><p>No seasons yet. Create a season to define Scripture scope and assign your students.</p></Panel> : <>
      <div className="training-season-toolbar"><label className="training-season-picker" htmlFor="overview-season"><span>Season</span><Select id="overview-season" value={selected.id} onChange={(e) => setSelectedId(e.target.value)}>{seasons.data?.map((s) => <option value={s.id} key={s.id}>{s.name}</option>)}</Select></label><div className="training-season-meta"><SeasonStatusBadge status={selected.status} /><Link to={`/admin/seasons/${selected.id}`}>Manage season →</Link></div></div>
      {coverage.isError ? <Notice tone="danger"><p>Student progress could not load.</p><Button variant="secondary" onClick={() => void coverage.refetch()}>Retry progress</Button></Notice> : coverage.isPending ? <Notice>Loading student progress…</Notice> : <>
        <div className="training-stats"><Panel as="div"><span className="training-icon-tile"><AppIcon name="users" /></span><div><strong>{studentCount}</strong><small>Assigned students</small></div></Panel><Link to={`/admin/students?filter=review&seasonId=${selected.id}`} className="ds-panel training-stat-link" aria-label={`${reviewStudentIds.size} ${reviewStudentIds.size === 1 ? "student needs" : "students need"} review — open the students who need review`}><span className="training-icon-tile training-due"><AppIcon name="review" /></span><div><strong>{reviewStudentIds.size}</strong><small>Need review</small></div></Link><Link to={`/admin/seasons/${selected.id}?step=students`} className="ds-panel training-stat-link" aria-label={`${selected.assignmentCount} ${selected.assignmentCount === 1 ? "assignment" : "assignments"} — open the assignment editor`}><span className="training-icon-tile"><AppIcon name="book" /></span><div><strong>{selected.assignmentCount}</strong><small>Assignments</small></div></Link></div>
        {(attention.length > 0 || engagement.data) && <Panel className="training-attention">
          <div className="training-panel-title"><h2>Needs attention</h2></div>
          {attention.length > 0 ? <ul>{attention.map(item => <li key={item.key}>{item.to ? <Link to={item.to} className="training-attention-link"><span className="training-icon-tile training-due"><AppIcon name={item.icon} /></span><p>{item.text}</p></Link> : <><span className="training-icon-tile training-due"><AppIcon name={item.icon} /></span><p>{item.text}</p></>}</li>)}</ul> : <p className="training-attention-clear">Everyone is practicing and up to date.</p>}
          <div className="training-attention-footer">
            {engagement.data && seasonEngagement.length > 0 && <small>This week {practicedThisWeek} of {seasonEngagement.length} practiced{practicedToday > 0 && <> · {practicedToday} today</>}</small>}
            <Link to="/admin/students">Open student directory →</Link>
          </div>
        </Panel>}
      </>}
      <div className="training-coach-actions"><div className="training-controls"><LinkButton to={`/admin/seasons/${selected.id}?step=students`}>Manage assignments <AppIcon name="arrow" /></LinkButton><LinkButton variant="secondary" to="/admin/practice">Plan team practice <AppIcon name="arrow" /></LinkButton></div></div>
      <Panel as="div" className="training-your-training"><span className="training-icon-tile"><AppIcon name="flame" /></span><div><strong>Your training</strong><small>{myStreak && myStreak.current > 0 && myXp ? `${myStreak.current}-day streak · Level ${myXp.level} · ${myXp.levelName} · ${myXp.total} XP` : "Practice in student mode to keep your own streak."}</small></div><Link to="/student">Open your Training HQ →</Link></Panel>
    </>}
      <Panel id="coach-insights" data-testid="coach-insights"><div className="training-section-heading"><h2>Coach Insights</h2><Link to="/admin/students">Student directory →</Link></div>
        <p>Who needs a hand and who is ready for the next quest — ranked by streak, XP this week, practice days, quests, level and achievement patches.</p>
        <div className="coach-insights-filters" role="group" aria-label="Filter students by status">
          <Button variant={insightFilter === "needs-help" ? "primary" : "secondary"} size="compact" aria-pressed={insightFilter === "needs-help"} onClick={() => setInsightFilter("needs-help")}>Needs help ({insightRows.filter((row) => row.status === "needs-help").length})</Button>
          <Button variant={insightFilter === "ready" ? "primary" : "secondary"} size="compact" aria-pressed={insightFilter === "ready"} onClick={() => setInsightFilter("ready")}>Ready ({insightRows.filter((row) => row.status === "ready").length})</Button>
          <Button variant={insightFilter === "all" ? "primary" : "secondary"} size="compact" aria-pressed={insightFilter === "all"} onClick={() => setInsightFilter("all")}>All ({insightRows.length})</Button>
        </div>
        {insights.isPending ? <Notice>Loading Coach Insights…</Notice> : insights.isError ? <Notice tone="danger"><p>Coach Insights could not load.</p><Button variant="secondary" onClick={() => void insights.refetch()}>Try again</Button></Notice> : visibleInsights.length ? <ul className="coach-insights-list">{visibleInsights.map((row) => <li key={row.studentId} className="coach-insights-row">
          <div className="coach-insights-row-head"><Link className="training-student-link" to={`/admin/students?studentId=${encodeURIComponent(row.studentId)}`}><ProfileAvatar userId={row.studentId} displayName={row.name} size={40} /><strong>{row.name}</strong></Link><Badge tone={row.status === "needs-help" ? "warning" : row.status === "ready" ? "success" : "neutral"}>{row.status === "needs-help" ? "Needs help" : row.status === "ready" ? "Ready" : "On track"}</Badge></div>
          {row.reasonLabel && <p className="coach-insights-reason">{row.reasonLabel}</p>}
          {row.noScopeNote && <p className="coach-insights-note">{row.noScopeNote}</p>}
          <p className="coach-insights-stats">{row.masteryPercent === null ? "No mastery yet" : `Mastery ${Math.round(row.masteryPercent)}% (${row.masteredCount} of ${row.eligibleVerseCount} verses)`} · Streak {row.streak} · {row.xpThisWeek.toLocaleString()} XP this week · {row.practiceDaysThisWeek}/7 practice days · Quests {row.quests.totalThisWeek ? `${row.quests.completedThisWeek}/${row.quests.totalThisWeek}` : "—"} · Level {row.level} {row.levelName} · {row.honorsEarned} achievement {row.honorsEarned === 1 ? "patch" : "patches"} · {progressActivity(row) ?? "No practice yet"}</p>
          <div className="coach-insights-actions">
            <LinkButton size="compact" variant="secondary" to={`/admin/assignments?studentId=${encodeURIComponent(row.studentId)}${row.seasonId ? `&seasonId=${encodeURIComponent(row.seasonId)}` : ""}`}>Assignments<span className="sr-only"> for {row.name}</span></LinkButton>
            <LinkButton size="compact" variant="secondary" to={`/admin/practice?inviteStudentId=${encodeURIComponent(row.studentId)}&inviteStudentName=${encodeURIComponent(row.name)}#create-event`}>Team quest<span className="sr-only"> for {row.name}</span></LinkButton>
          </div>
        </li>)}</ul> : <p>{insightFilter === "needs-help" ? "No one needs help right now — the whole team is on track." : insightFilter === "ready" ? "No one is marked Ready yet." : "No students yet."}</p>}
      </Panel>
  </div>;
}
