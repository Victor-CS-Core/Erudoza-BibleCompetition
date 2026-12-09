import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import { trainingApi } from "../../api/training";
import type { SkillScores } from "../../api/trainingTypes";
import { useAuth } from "../../auth/AuthContext";
import { PbeFlagAnswer } from "../practice/PbeFlagAnswer";
import { PatchArtwork } from "../../components/ui/PatchArtwork";
import { Badge, Button, HonorArtwork, LinkButton, LoadingState, Notice, PageHeader, Panel, ProgressMeter } from "../../components/ui";
import { evidenceDate, honorAsset, trainingLink } from "./trainingAssets";
import { LevelCrest, MomentCard } from "../../components/game/GameLayer";
import "./student.css";
import "./student-collections.css";
const skillNames: [keyof SkillScores, string][] = [["exactWording", "Wording"], ["reference", "Reference"], ["sequence", "Sequence"], ["recognition", "Recognition"], ["factualRecall", "Factual recall"]];
export function SessionRecapPage() {
  const { sessionId } = useParams();
  const [params, setParams] = useSearchParams();
  const { me } = useAuth();
  const recap = useQuery({ queryKey: ["training-recap", sessionId, me?.organizationId, me?.userId], queryFn: () => trainingApi.recap(sessionId!), enabled: !!sessionId });
  const data = recap.data;
  const earnedMilestones = data?.earnedBadges.filter(honor => honor.earnedAtUtc) ?? [];
  const featuredMilestone = earnedMilestones[0];
  const seasonId = data?.seasonId ?? params.get("seasonId");
  useEffect(() => {
    if (data?.seasonId && params.get("seasonId") !== data.seasonId) {
      const next = new URLSearchParams(params); next.set("seasonId", data.seasonId); setParams(next, { replace: true });
    }
  }, [data?.seasonId, params, setParams]);
  const link = (path: string) => trainingLink(path, seasonId);
  const firstName = me?.displayName?.trim().split(/\s+/)[0];
  const [shareState, setShareState] = useState<"idle" | "copied" | "failed">("idle");
  const personalBest = data?.personalBest ?? null;
  const weeklyGoalComplete = !!data?.weeklyGoalComplete;
  const questsCompleted = data?.questsCompleted ?? [];
  const hasCelebration = !!featuredMilestone || !!personalBest?.accuracyBeaten || !!personalBest?.correctBeaten || !!weeklyGoalComplete || !!data?.levelUp || questsCompleted.length > 0;
  const shareText = data && data.version !== "legacy-counts" && hasCelebration
    ? `I completed a ${data.mode} practice session on Erudoza: ${data.correct} of ${data.attempted} correct${personalBest && (personalBest.accuracyBeaten || personalBest.correctBeaten) ? " — a new personal best!" : ""}${featuredMilestone ? ` Earned the ${featuredMilestone.title} milestone!` : ""}${questsCompleted.length ? ` Completed quests: ${questsCompleted.map(quest => quest.title).join(", ")} (+${questsCompleted.length * 25} XP).` : ""}`
    : null;
  const share = async () => {
    if (!shareText) return;
    try {
      await navigator.clipboard.writeText(shareText);
      setShareState("copied");
    } catch {
      const area = document.createElement("textarea");
      area.value = shareText;
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
        setShareState("copied");
      } catch {
        setShareState("failed");
      }
      document.body.removeChild(area);
    }
  };
  const pbeResults = data?.version === "pbe-daily-v2" && <Panel><h2>Your checked answers</h2>
    {data.provisional && <Notice>{data.pendingCount} answer{data.pendingCount === 1 ? " is" : "s are"} awaiting review. These scores are not final yet; you can keep practicing.</Notice>}
    {data.finalizedAvailablePoints !== undefined && <p>Final score so far: {data.finalizedEarnedPoints} / {data.finalizedAvailablePoints} points. Answers still being checked do not count yet.</p>}
    {data.results?.map((result, index) => <div key={result.attemptId}><h3>Answer {index + 1}</h3><p>{result.earnedPoints} / {result.availablePoints} points</p>{result.dispute?.status === "Resolved" && <p>Originally {result.originalEarnedPoints} points; the coach’s correction is saved separately.</p>}<PbeFlagAnswer activity="Solo" sessionId={data.sessionId} attemptId={result.attemptId} review={result.dispute}/></div>)}
    <Button variant="secondary" onClick={() => void recap.refetch()}>Refresh reviewed scores</Button>
    <p>One session alone does not earn a chapter stamp — stamps come from remembering the passages again later, on your own.</p>
    <LinkButton variant="secondary" to={link('/student/progress')}>See current PBE chapter progress</LinkButton>
  </Panel>;
  return <div className="training-dashboard training-recap"><PageHeader title="Session recap" description={data?.version==="pbe-daily-v2"?"How you did — your PBE answers and today's effort.":"How you did, passage by passage."} action={<LinkButton variant="secondary" to={link("/student")}>Back to training</LinkButton>} />
    {!sessionId ? <Notice tone="danger">This recap link is incomplete. Return to training to find your session.</Notice> : recap.isPending ? <LoadingState label="Loading your saved recap…" /> : recap.isError && recap.error instanceof ApiError && recap.error.status === 409 ? <Panel><h2>This session is still in progress</h2><LinkButton to={link(`/student/study?sessionId=${encodeURIComponent(sessionId)}`)}>Resume session</LinkButton></Panel> : recap.isError ? <Notice tone="danger">This recap is not available — it may belong to someone else. <Button variant="secondary" onClick={() => void recap.refetch()}>Try again</Button></Notice> : data?.interrupted ? <><Panel><Badge>Interrupted rehearsal</Badge><h2>Earlier answers are saved</h2><p>{data.correct} fully correct from {data.attempted} accepted attempts.</p>{data.version !== "pbe-daily-v2" && data.results?.map(result=><p key={result.attemptId}>{result.earnedPoints} / {result.availablePoints} points</p>)}<LinkButton to={link('/student/study?mode=Simulation&format=Pbe')}>Start another solo timed rehearsal</LinkButton></Panel>{pbeResults}</> : data && !data.completedAtUtc ? <Panel><h2>This session is still in progress</h2><p>Complete your session to save its recap.</p><LinkButton to={link(`/student/study?sessionId=${encodeURIComponent(data.sessionId)}&mode=${encodeURIComponent(data.mode)}`)}>Resume session</LinkButton></Panel> : data && <>
      <div className="training-recap-layout">
        <div className="training-recap-main-col">
        {(() => {
          // Moment levels: Big only for a level up or an earned milestone
          // (the single CelebrationBurst lives inside the Big MomentCard);
          // personal bests, the weekly goal and quest completions are Lines;
          // everything else is a Silent tally. Every figure below is one of
          // the recap's own saved numbers — nothing is invented.
          const tally = [
            { label: "Correct answers", value: data.correct },
            ...(data.partial && data.partial > 0 ? [{ label: "Partial answers", value: data.partial }] : []),
            ...(data.spellingCorrected && data.spellingCorrected > 0 ? [{ label: "Spelling fixes", value: data.spellingCorrected }] : []),
            { label: "Answers given", value: data.attempted },
            { label: "Session goal (cards)", value: data.targetCardCount },
            ...(data.xp ? [{ label: "XP earned", value: `+${data.xp.earned}` }] : []),
          ];
          if (data.levelUp) return <MomentCard level="big" title="Level up!" description={`${data.levelUp.fromName} → ${data.levelUp.toName}`} artwork={<LevelCrest level={data.levelUp.to} levelName={data.levelUp.toName} size="moment" />} tally={tally} />;
          if (featuredMilestone) return <MomentCard level="big" title={featuredMilestone.title} description={featuredMilestone.scopeLabel} artwork={<HonorArtwork {...honorAsset(featuredMilestone.key)} size={176} />} tally={tally}>
            <Badge tone="success">Milestone recorded</Badge>
            <p><small><time dateTime={featuredMilestone.earnedAtUtc!}>{evidenceDate(featuredMilestone.earnedAtUtc!)}</time></small></p>
          </MomentCard>;
          return <MomentCard level="silent" title={data.fullTargetReached ? "Practice complete" : "Practice saved"} tally={tally} />;
        })()}
        <Panel className="training-recap-main">
          <Badge tone={data.fullTargetReached ? "success" : "neutral"}>{data.mode} · {data.fullTargetReached ? "Complete" : "Saved"}</Badge>
          <h2 className="training-recap-title">{data.fullTargetReached ? (firstName ? `Nice work, ${firstName} — practice complete.` : "Practice complete.") : "Your practice is saved."}</h2>
          {hasCelebration && <div className="training-recap-celebrations" role="status">
            {personalBest && (personalBest.accuracyBeaten || personalBest.correctBeaten) && <MomentCard level="line" title="New personal best!" description={personalBest.accuracyBeaten && personalBest.correctBeaten ? "Your best accuracy and most correct answers in one session." : personalBest.accuracyBeaten ? "Your best accuracy in a single session." : "Your most correct answers in a single session."} />}
            {weeklyGoalComplete && <MomentCard level="line" title="Weekly goal complete!" description="You hit your practice target for this week." />}
            {questsCompleted.length >= 3
              ? <MomentCard level="line" title="Quest triple complete!" description={`All ${questsCompleted.length} quests finished — the +25 XP triple bonus is yours.`} />
              : questsCompleted.map(quest => <MomentCard key={quest.key} level="line" title={`Quest complete: ${quest.title}!`} description="+25 XP" />)}
          </div>}
          <p>You got {data.correct} of {data.attempted} right.</p>
          {((!data.levelUp && !featuredMilestone) || (data.levelUp && featuredMilestone)) && <div className="training-recap-award">
            {featuredMilestone ? <>
              <HonorArtwork {...honorAsset(featuredMilestone.key)} size={176} />
              <h3>{featuredMilestone.title}</h3>
              <Badge tone="success">Milestone recorded</Badge>
              <p><small>{featuredMilestone.scopeLabel} · <time dateTime={featuredMilestone.earnedAtUtc!}>{evidenceDate(featuredMilestone.earnedAtUtc!)}</time></small></p>
            </> : <PatchArtwork src="/brand/erudoza-patch-192.webp" size={176} alt="Erudoza field guide patch" />}
          </div>}
          <p><small>Completed <time dateTime={data.completedAtUtc!}>{evidenceDate(data.completedAtUtc!)}</time></small></p>
          {!data.fullTargetReached && <p>You wrapped up early — everything you answered is saved.</p>}
          <div className="training-recap-actions">
            <LinkButton to={link("/student")}>Back to Training HQ</LinkButton>
            <div className="training-recap-celebrate">
              <LinkButton variant="ghost" to={link("/student/honors")}>View Achievement patches</LinkButton>
              {shareText && <Button variant="secondary" onClick={() => void share()}>{shareState === "copied" ? "Copied to clipboard" : "Share your progress"}</Button>}
            </div>
            {shareState === "failed" && <p><small>Copy didn’t work on this device. Your summary: {shareText}</small></p>}
          </div>
        </Panel>
        </div>
        <aside className="training-recap-side" aria-label="Saved practice details">
          {pbeResults}
          {data.version === "legacy-counts" ? <Notice>This is an older session — back then we only saved the totals, so there is no passage-by-passage detail.</Notice> : <>
            <Panel><h2>What you practiced</h2><p>{data.version==="pbe-daily-v2"?"Finishing today counts your effort. Passages you missed will come back for review.":"These are this session’s saved contributions. Later practice may change current scores."}</p>
              {!data.passageChanges.length && data.version!=="pbe-daily-v2" && <p>No passage skill changes were recorded.</p>}
              <ul className="training-passage-list">{data.passageChanges.map((passage, index) => <li key={`${data.sessionId}:${passage.knowledgeUnitId}`}>
                <details className="ds-disclosure training-recap-passage" open={index === 0}>
                <summary><h3>{passage.title}</h3></summary>
                <dl className="training-recap-skill-progress">{skillNames.map(([key, label]) => <div key={key}>
                  <dt>{label}</dt><dd>{passage.before && passage.after ? `${passage.before[key]} → ${passage.after[key]}` : `${passage.delta[key] > 0 ? "+" : ""}${passage.delta[key]} contributed`}</dd>
                  {passage.after && <dd className="training-recap-skill-meter"><ProgressMeter label={`${passage.title}: saved ${label.toLowerCase()} score`} value={passage.after[key]} max={100} /></dd>}
                </div>)}</dl>
                {(!passage.before || !passage.after) && <details className="ds-disclosure"><summary>See your saved answers</summary><p>You may have practiced other sessions in between — each answer shows its own before-and-after scores.</p>{passage.events.map(event => <div key={event.attemptId}><time dateTime={event.acceptedAtUtc}>{new Date(event.acceptedAtUtc).toLocaleString()}</time><dl className="training-recap-skills">{skillNames.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{event.before[key]} → {event.after[key]}</dd></div>)}</dl></div>)}</details>}
                </details>
              </li>)}</ul>
              <LinkButton variant="secondary" to={link("/student")}>View current progress</LinkButton>
            </Panel>
            {!!data.missionSteps.length && <Panel><h2>Today's training</h2><ul className="training-mission-steps">{data.missionSteps.map(step => <li key={step.kind}><strong>{step.kind === "Practice" ? "Daily drill" : "Review"}</strong><span>{step.completed} / {step.target}</span><Badge>{step.status}</Badge></li>)}</ul></Panel>}
            {earnedMilestones.length > 1 && <Panel><h2>More milestones recorded in this session</h2><div className="training-honor-preview-items">{earnedMilestones.slice(1).map((honor, index) => <div key={`${honor.key}:${index}`}><HonorArtwork {...honorAsset(honor.key)} /><h3>{honor.title}</h3><p>{honor.scopeLabel}</p><time dateTime={honor.earnedAtUtc!}>{evidenceDate(honor.earnedAtUtc!)}</time></div>)}</div></Panel>}
          </>}
          <Panel><h2>Your week</h2>
            {data.newlyCreditedDay && <p>Practice day credited: {data.creditedLocalDate}.</p>}
            {!data.newlyCreditedDay && data.fullTargetReached && <p>Today already counted toward your week — one practice day per day, max.</p>}
            {data.missionLocalDate && data.creditedLocalDate && data.missionLocalDate !== data.creditedLocalDate && <p>Planned for {data.missionLocalDate}; counted on {data.creditedLocalDate}, the day you finished it.</p>}
            <p><small>Everything you answered is saved. Come back whenever you are ready for more.</small></p>
            <LinkButton variant="secondary" to={link(`/student/study?mode=Practice&format=${data.version==="pbe-daily-v2"?"Pbe":"Memory"}`)}>Practice again</LinkButton>
            {data.version === "legacy-counts" && <LinkButton variant="ghost" to={link("/student")}>View current progress</LinkButton>}
          </Panel>
        </aside>
      </div>
    </>}
  </div>;
}
