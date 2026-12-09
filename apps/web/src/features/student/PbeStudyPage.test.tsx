import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../api/client';
import { trainingApi } from '../../api/training';
import { StudyPage } from './StudyPage';
import { pbeAskType } from './PbeStudyPage';
import type { PbePresentationState, PbeResumedSession } from '../../api/pbeTypes';
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ me: { organizationId: 'org', userId: 'student' } }) }));
vi.mock('../study/pbeSpeech', async importOriginal => { const actual = await importOriginal<typeof import('../study/pbeSpeech')>(); return { ...actual, hearAnswer: vi.fn().mockResolvedValue(undefined) }; });
const saved: PbeResumedSession = { session: { id: 'pbe-session', seasonId: 'season', format: 'Pbe', mode: 'Practice', status: 'Active', targetCardCount: 2 }, card: { id: 'card', sessionId: 'pbe-session', format: 'Pbe', sequence: 1, total: 2, assisted: false, question: { id: 'question', version: 1, prompt: 'Name both labels.', reference: 'GEN 1:1', kind: 'List', partPoints: [1, 1], points: 2, durationSeconds: 30 } }, attempt: null, summary: null };
const result = { attemptId: 'attempt', earnedPoints: 1, availablePoints: 2, expectedParts: ['Alpha', 'Beta'], sourceEvidence: 'Alpha and Beta', citation: 'GEN 1:1', unaided: false, acceptedAtUtc: '2026-09-12T00:00:00.000Z', acceptedSequence: 1, alreadyProcessed: false };
function mount(path: string) { const router = createMemoryRouter([{ path: '/student/study', element: <StudyPage /> }, { path: '/student/sessions/:sessionId/recap', element: <p>Saved recap</p> }], { initialEntries: [path] }); render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterProvider router={router}/></QueryClientProvider>); return router; }
beforeEach(() => {
    vi.spyOn(api, 'progress').mockResolvedValue({ seasonId: 'season', seasonName: 'Season', seasonStatus: 'Active', pbeEnabled: true, assignments: [], masteredCount: 0, reviewDueCount: 0, attemptCount: 0, mastery: [] });
    vi.spyOn(api, 'resumeSession').mockResolvedValue(saved as never);
    vi.spyOn(api, 'startSession');
    vi.spyOn(api, 'nextCard');
    vi.spyOn(api, 'nextPbeCard').mockResolvedValue(saved.card!);
    vi.spyOn(api, 'completeSession');
    vi.spyOn(api, 'submitPbeAttempt').mockResolvedValue(result);
    vi.spyOn(api, 'pbeTimed');
    vi.spyOn(api, 'pbeTimedStatus');
    vi.spyOn(api, 'pbeSource').mockResolvedValue({ assisted: true, sources: [{ citation: 'GEN 1:1', canonicalText: 'Alpha and Beta' }] });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); sessionStorage.clear(); });
it('uses the saved PBE format despite a Memory URL and preserves server-recorded aid and partial feedback', async () => {
    mount('/student/study?sessionId=pbe-session&format=Memory');
    await screen.findByLabelText('Answer 1');
    // R1: the live PBE session stage carries the session-active marker.
    expect(screen.getByTestId('submit-answer').closest('.er-study-stage')).toHaveAttribute('data-session-active', 'true');
    expect(api.startSession).not.toHaveBeenCalled();
    expect(api.nextCard).not.toHaveBeenCalled();
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Answer 1'), { target: { value: 'Alpha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read source with assistance' }));
    await screen.findByText('Source assistance is recorded for this card.');
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    await screen.findByText('1 / 2 points');
    expect(screen.getByTestId('feedback-source')).toHaveTextContent('Alpha and Beta');
    expect(api.submitPbeAttempt).toHaveBeenCalledWith('pbe-session', expect.objectContaining({ answers: ['Alpha', ''], hintsUsed: true }));
});
it.each([
    ['ShortAnswer', 'Short answer', 'Answer with the key facts — your own words are fine.'],
    ['List', 'List', 'Give every part. When the parts come in an order, keep that order.'],
    ['ExactWords', 'Exact words', 'Give the verse’s exact wording.'],
    ['TrueFalse', 'True or false', 'Decide whether the statement is true or false.'],
] as const)('labels a %s card with its kind and what that kind expects', async (kind, label, framing) => {
    vi.mocked(api.resumeSession).mockResolvedValue({ ...saved, card: { ...saved.card!, question: { ...saved.card!.question, kind } } } as never);
    mount('/student/study?sessionId=pbe-session');
    const kindLine = await screen.findByTestId('pbe-kind');
    expect(kindLine).toHaveTextContent(label);
    expect(kindLine).toHaveTextContent(framing);
});
it('frames the ask from the prompt opening word (card 52)', async () => {
    mount('/student/study?sessionId=pbe-session');
    // The fixture prompt is "Name both labels." — a Name prompt asks what.
    expect(await screen.findByTestId('pbe-ask')).toHaveTextContent('Asks what');
});
it.each([
    ['Who carried the ark?', 'Asks who'],
    ['Where was the ark kept?', 'Asks where'],
    ['When did the flood begin?', 'Asks when'],
    ['What does the verse call the light?', 'Asks what'],
    ['Describe the scene at the river.', null],
] as const)('derives the ask type for %s', (prompt, expected) => {
    expect(pbeAskType(prompt)).toBe(expected);
});
it('offers the turn-it-around and what-comes-next study templates after feedback, covered until uncovered (card 52)', async () => {
    mount('/student/study?sessionId=pbe-session');
    await screen.findByLabelText('Answer 1');
    fireEvent.change(screen.getByLabelText('Answer 1'), { target: { value: 'Alpha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    await screen.findByText('1 / 2 points');
    const templates = await screen.findByTestId('pbe-study-templates');
    // Turn it around: the reference stays covered until uncovered.
    expect(screen.queryByTestId('pbe-template-reference')).not.toBeInTheDocument();
    fireEvent.click(within(templates).getByRole('button', { name: 'Uncover the reference' }));
    expect(screen.getByTestId('pbe-template-reference')).toHaveTextContent('GEN 1:1');
    // What comes next: the List lead shows Alpha; Beta stays covered.
    expect(templates).toHaveTextContent('Alpha …');
    expect(screen.queryByTestId('pbe-template-next')).not.toBeInTheDocument();
    fireEvent.click(within(templates).getByRole('button', { name: 'Uncover what comes next' }));
    expect(screen.getByTestId('pbe-template-next')).toHaveTextContent('Beta');
    // Templates are unscored: the graded line is untouched.
    expect(screen.getByText('1 / 2 points')).toBeInTheDocument();
});
it('continues the verse for Exact words cards and offers no continuation for True or false (card 52)', async () => {
    const exactResult = { ...result, earnedPoints: 2, expectedParts: ['Alpha and Beta went up'] };
    vi.mocked(api.resumeSession).mockResolvedValue({ ...saved, card: { ...saved.card!, question: { ...saved.card!.question, kind: 'ExactWords', partPoints: [2] } } } as never);
    vi.mocked(api.submitPbeAttempt).mockResolvedValue(exactResult);
    mount('/student/study?sessionId=pbe-session');
    await screen.findByLabelText('Answer 1');
    fireEvent.change(screen.getByLabelText('Answer 1'), { target: { value: 'Alpha and Beta went up' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    const templates = await screen.findByTestId('pbe-study-templates');
    expect(templates).toHaveTextContent('Alpha and Beta …');
    fireEvent.click(within(templates).getByRole('button', { name: 'Uncover what comes next' }));
    expect(screen.getByTestId('pbe-template-next')).toHaveTextContent('went up');
});
it('uses saved Memory despite enabled PBE and a contradictory URL without running PBE effects', async () => {
    vi.mocked(api.resumeSession).mockResolvedValue({ session: { id: 'memory', seasonId: 'season', mode: 'Practice', status: 'Active', targetCardCount: 8 }, card: { id: 'm-card', sessionId: 'memory', activityType: 'MissingWords', citation: 'GEN 1:1', prompt: 'Memory ____', tokens: [{ index: 0, display: 'Memory', hidden: false }, { index: 2, display: '____', hidden: true }], sequence: 1, total: 8 }, attempt: null, summary: null });
    mount('/student/study?sessionId=memory&format=Pbe');
    await screen.findByRole('textbox', { name: 'Blank 1 of 1' });
    expect(api.nextPbeCard).not.toHaveBeenCalled();
    expect(api.startSession).not.toHaveBeenCalled();
});
it('restores and retries the exact pending text without permitting a changed answer', async () => {
    sessionStorage.setItem('erudoza:pbe-attempt:pbe-session', JSON.stringify({ clientSubmissionId: 'pending', challengeCardId: 'card', answers: ['Alpha', 'wrong'], hintsUsed: false }));
    vi.mocked(api.submitPbeAttempt).mockRejectedValueOnce(new ApiError('Offline', 503));
    mount('/student/study?sessionId=pbe-session');
    const input = await screen.findByLabelText('Answer 1');
    expect(input).toHaveValue('Alpha');
    expect(input).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry saved answer' }));
    await screen.findByText('Offline');
    fireEvent.click(screen.getByRole('button', { name: 'Retry saved answer' }));
    await screen.findByText('1 / 2 points');
    expect(vi.mocked(api.submitPbeAttempt).mock.calls[0]).toEqual(vi.mocked(api.submitPbeAttempt).mock.calls[1]);
});
it('starts PBE Simulation as shortened timed practice', async () => {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Suggested' } } as never);
    vi.mocked(api.startSession).mockResolvedValue({ ...saved.session, mode: 'Simulation' });
    mount('/student/study?seasonId=season&format=Pbe&mode=Simulation');
    await waitFor(() => expect(api.startSession).toHaveBeenCalledWith('season', 'Simulation', expect.objectContaining({ clientStartId: expect.any(String) }), 'Pbe'));
});
it('starts PBE Checkpoint as a timed run on the official clock', async () => {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Suggested' } } as never);
    vi.mocked(api.startSession).mockResolvedValue({ ...saved.session, mode: 'Checkpoint' });
    mount('/student/study?seasonId=season&format=Pbe&mode=Checkpoint');
    await waitFor(() => expect(api.startSession).toHaveBeenCalledWith('season', 'Checkpoint', expect.objectContaining({ clientStartId: expect.any(String) }), 'Pbe'));
});
it('starts PBE MockHalf as a timed 45-question run', async () => {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Suggested' } } as never);
    vi.mocked(api.startSession).mockResolvedValue({ ...saved.session, mode: 'MockHalf', targetCardCount: 45 });
    mount('/student/study?seasonId=season&format=Pbe&mode=MockHalf');
    await waitFor(() => expect(api.startSession).toHaveBeenCalledWith('season', 'MockHalf', expect.objectContaining({ clientStartId: expect.any(String) }), 'Pbe'));
});
it('holds a saved MockFull at its halftime break until the learner continues', async () => {
    const card46 = { ...saved.card!, id: 'card-46', sequence: 46, total: 90 };
    vi.spyOn(api, 'resumePbeBreak').mockResolvedValue(card46);
    vi.mocked(api.resumeSession).mockResolvedValue({ ...saved, session: { ...saved.session, mode: 'MockFull', targetCardCount: 90, break: { afterAttempts: 45, startedAtMs: 1760000000000, resumedAtMs: null } }, card: { ...saved.card!, sequence: 45, total: 90 } } as never);
    mount('/student/study?sessionId=pbe-session&format=Pbe');
    const panel = await screen.findByTestId('pbe-break');
    expect(panel).toHaveTextContent('You’ve answered 45 of 90 questions');
    expect(screen.queryByTestId('challenge-card')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('resume-after-break'));
    await waitFor(() => expect(api.resumePbeBreak).toHaveBeenCalledWith('pbe-session'));
    expect(await screen.findByRole('button', { name: /ready to hear/i })).toBeVisible();
    expect(screen.queryByTestId('pbe-break')).not.toBeInTheDocument();
});
it('runs a saved Checkpoint through the timed authority with checkpoint framing', async () => {
    vi.mocked(api.resumeSession).mockResolvedValue({ ...saved, session: { ...saved.session, mode: 'Checkpoint' } } as never);
    vi.mocked(api.pbeTimedStatus).mockResolvedValue({ status: 'NotPresented', questionId: 'card', revision: 0, serverNow: new Date().toISOString(), feedbackDeferred: true } as never);
    const presented: PbePresentationState = { questionId: 'card', revision: 1, delivery: 'TextFallback', requiredScribeIds: ['student'], readyScribeIds: [], responseStartsAtMs: null, responseEndsAtMs: null, status: 'Presenting', serverNow: new Date().toISOString(), feedbackDeferred: true };
    const armed: PbePresentationState = { ...presented, readyScribeIds: ['student'], responseStartsAtMs: Date.now() + 3000, responseEndsAtMs: Date.now() + 33000, status: 'Armed' };
    vi.mocked(api.pbeTimed).mockResolvedValueOnce(presented).mockResolvedValueOnce(armed);
    mount('/student/study?sessionId=pbe-session&format=Pbe');
    fireEvent.click(await screen.findByRole('button', { name: /ready to hear/i }));
    fireEvent.click(await screen.findByRole('button', { name: /finished first reading/i }));
    fireEvent.click(screen.getByRole('button', { name: /finished second reading/i }));
    expect(await screen.findByTestId('challenge-card')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'PBE checkpoint' })).toBeVisible();
    expect(screen.getByTestId('exam-mode-banner')).toHaveTextContent('Timed run on the official clock');
    expect(api.submitPbeAttempt).not.toHaveBeenCalled();
});
it('runs a saved Rescue session untimed with immediate feedback', async () => {
    vi.mocked(api.resumeSession).mockResolvedValue({ ...saved, session: { ...saved.session, mode: 'Rescue' } } as never);
    mount('/student/study?sessionId=pbe-session&format=Pbe');
    await screen.findByLabelText('Answer 1');
    expect(screen.getByText('Untimed rescue')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Answer 1'), { target: { value: 'Alpha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    await screen.findByText('1 / 2 points');
    expect(api.submitPbeAttempt).toHaveBeenCalledWith('pbe-session', expect.objectContaining({ answers: ['Alpha', ''] }));
    expect(api.pbeTimed).not.toHaveBeenCalled();
});
it('retries a guarded chapter action with the same selector and client start identity', async () => {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Suggested' } } as never);
    vi.mocked(api.startSession).mockRejectedValueOnce(new ApiError('Connection lost', 503)).mockResolvedValueOnce(saved.session);
    mount('/student/study?seasonId=season&format=Pbe&mode=Review&startId=chapter-start&progressScopeKey=group%3Achapter%3Apack%3ADaniel%3A1%3As1%3As3&progressScopeVersion=scope-v1');
    fireEvent.click(await screen.findByRole('button', { name: 'Retry start' }));
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(2));
    const expectedTraining = { clientStartId: 'chapter-start', timeZone: expect.any(String) };
    const expectedSelection = { progressScope: { key: 'group:chapter:pack:Daniel:1:s1:s3', scopeVersion: 'scope-v1' } };
    expect(vi.mocked(api.startSession).mock.calls[0]).toEqual(['season', 'Review', expectedTraining, 'Pbe', undefined, expectedSelection]);
    expect(vi.mocked(api.startSession).mock.calls[1]).toEqual(vi.mocked(api.startSession).mock.calls[0]);
    expect(expectedTraining).not.toHaveProperty('missionId');
});
it.each(['PBE_CHAPTER_SCOPE_STALE', 'PBE_CHAPTER_CURSOR_STALE'])('returns a %s guarded action to current chapter progress instead of retrying the old selector', async code => {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Suggested' } } as never);
    vi.mocked(api.startSession).mockRejectedValue(new ApiError(code, 409, undefined, code));
    mount('/student/study?seasonId=season&format=Pbe&mode=Practice&startId=stale-start&progressScopeKey=chapter%3Apack%3ADaniel%3A1&progressScopeVersion=old-scope');
    expect(await screen.findByRole('alert')).toHaveTextContent('This chapter action is out of date');
    expect(screen.queryByRole('button', { name: 'Retry start' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Return to chapter progress' })).toHaveAttribute('href', '/student?seasonId=season');
});
it('shows a terminal interrupted rehearsal with an independent restart instead of requesting the old card',async()=>{
    vi.mocked(api.resumeSession).mockResolvedValue({...saved,session:{...saved.session,mode:'Simulation',status:'Interrupted'},card:null,summary:{sessionId:'pbe-session',format:'Pbe',mode:'Simulation',attempted:1,status:'Interrupted',earnedPoints:1,availablePoints:2,results:[result]},interruption:{status:'Interrupted',restartAllowed:true}} as never);
    mount('/student/study?sessionId=pbe-session&format=Pbe');
    expect(await screen.findByText(/Earlier accepted answers are retained/)).toBeInTheDocument();
    expect(screen.getByText('1 / 2 points')).toBeVisible();
    expect(screen.getByRole('link',{name:'View partial recap'})).toHaveAttribute('href',expect.stringContaining('/student/sessions/pbe-session/recap'));
    expect(screen.getByRole('link',{name:'Start another shortened timed practice'})).toHaveAttribute('href',expect.stringContaining('mode=Simulation'));
    expect(api.nextPbeCard).not.toHaveBeenCalled();
});
it('rejects an initial receipt for another card instead of advancing',async()=>{
    vi.mocked(api.resumeSession).mockResolvedValue({...saved,session:{...saved.session,mode:'Simulation'}} as never);
    vi.mocked(api.pbeTimedStatus).mockResolvedValue({attemptId:'old',acceptedAtUtc:new Date().toISOString(),acceptedSequence:1,alreadyProcessed:true,feedbackDeferred:true,questionId:'previous'});
    mount('/student/study?sessionId=pbe-session&format=Pbe');await waitFor(()=>expect(api.pbeTimedStatus).toHaveBeenCalled());
    expect(api.nextPbeCard).not.toHaveBeenCalled();expect(api.completeSession).not.toHaveBeenCalled();
});
it('restores an armed Simulation window on refresh without presenting or acknowledging again',async()=>{
    vi.mocked(api.resumeSession).mockResolvedValue({...saved,session:{...saved.session,mode:'Simulation'}} as never);
    vi.mocked(api.pbeTimedStatus).mockResolvedValue({questionId:'card',revision:1,delivery:'TextFallback',requiredScribeIds:['student'],readyScribeIds:['student'],responseStartsAtMs:Date.now()-1000,responseEndsAtMs:Date.now()+30000,status:'Armed',serverNow:new Date().toISOString(),feedbackDeferred:true});
    mount('/student/study?sessionId=pbe-session&format=Pbe');
    expect(await screen.findByTestId('challenge-card')).toBeVisible();
    expect(api.pbeTimed).not.toHaveBeenCalled();
});
it('retries a lost acknowledgement response without opening a replacement card',async()=>{
    vi.mocked(api.resumeSession).mockResolvedValue({...saved,session:{...saved.session,mode:'Simulation'}} as never);
    vi.mocked(api.pbeTimedStatus).mockResolvedValue({status:'NotPresented',questionId:'card',revision:0,serverNow:new Date().toISOString(),feedbackDeferred:true} as never);
    const presented:PbePresentationState={questionId:'card',revision:1,delivery:'TextFallback',requiredScribeIds:['student'],readyScribeIds:[],responseStartsAtMs:null,responseEndsAtMs:null,status:'Presenting',serverNow:new Date().toISOString(),feedbackDeferred:true};
    const armed:PbePresentationState={...presented,readyScribeIds:['student'],responseStartsAtMs:Date.now()+3000,responseEndsAtMs:Date.now()+33000,status:'Armed'};
    vi.mocked(api.pbeTimed).mockResolvedValueOnce(presented).mockRejectedValueOnce(new ApiError('Connection lost',503)).mockResolvedValueOnce(presented).mockResolvedValueOnce(armed);
    mount('/student/study?sessionId=pbe-session&format=Pbe');
    fireEvent.click(await screen.findByRole('button',{name:/ready to hear/i}));
    fireEvent.click(await screen.findByRole('button',{name:/finished first reading/i}));fireEvent.click(screen.getByRole('button',{name:/finished second reading/i}));
    expect(await screen.findByText('Connection lost')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:/finished second reading/i}));
    expect(await screen.findByTestId('challenge-card')).toBeVisible();
    expect(vi.mocked(api.pbeTimed).mock.calls.map(call=>(call[1] as {action:string}).action)).toEqual(['present','ack','present','ack']);
});
it('reconciles a blank expired window and advances from the server receipt',async()=>{
    vi.useFakeTimers();
    vi.mocked(api.resumeSession).mockResolvedValue({...saved,session:{...saved.session,mode:'Simulation'}} as never);
    vi.mocked(api.pbeTimedStatus).mockResolvedValueOnce({questionId:'card',revision:1,delivery:'TextFallback',requiredScribeIds:['student'],readyScribeIds:['student'],responseStartsAtMs:Date.now()-40000,responseEndsAtMs:Date.now()-1000,status:'Armed',serverNow:new Date().toISOString(),feedbackDeferred:true}).mockResolvedValueOnce({attemptId:'attempt',acceptedAtUtc:new Date().toISOString(),acceptedSequence:1,alreadyProcessed:true,feedbackDeferred:true,responseLockedAtUtc:new Date().toISOString(),questionId:'card'});
    mount('/student/study?sessionId=pbe-session&format=Pbe');
    await vi.waitFor(()=>expect(api.pbeTimedStatus).toHaveBeenCalledTimes(1));
    await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
    expect(api.nextPbeCard).toHaveBeenCalledWith('pbe-session');
});
it('keeps polling Settled, NotPresented and transient failures until the final-card receipt completes',async()=>{
    vi.useFakeTimers();const finalCard={...saved.card!,sequence:1,total:1};
    vi.mocked(api.resumeSession).mockResolvedValue({...saved,session:{...saved.session,mode:'Simulation'},card:finalCard} as never);
    const base:PbePresentationState={questionId:'card',revision:1,delivery:'TextFallback',requiredScribeIds:['student'],readyScribeIds:['student'],responseStartsAtMs:Date.now()-40000,responseEndsAtMs:Date.now()-1000,status:'Armed',serverNow:new Date().toISOString(),feedbackDeferred:true};
    vi.mocked(api.pbeTimedStatus).mockResolvedValueOnce(base).mockResolvedValueOnce({...base,status:'Settled'}).mockResolvedValueOnce({...base,status:'NotPresented',responseStartsAtMs:null,responseEndsAtMs:null}).mockRejectedValueOnce(new ApiError('Still delivering',503)).mockResolvedValueOnce({attemptId:'attempt',acceptedAtUtc:new Date().toISOString(),acceptedSequence:1,alreadyProcessed:true,feedbackDeferred:true,questionId:'card'});
    vi.mocked(api.completeSession).mockResolvedValue({} as never);mount('/student/study?sessionId=pbe-session&format=Pbe');await vi.waitFor(()=>expect(api.pbeTimedStatus).toHaveBeenCalledTimes(1));
    await act(async()=>{await vi.advanceTimersByTimeAsync(2500);});
    expect(api.completeSession).toHaveBeenCalledWith('pbe-session');expect(api.nextPbeCard).not.toHaveBeenCalled();
});
it('starts PBE practice from the Learn card when PBE is the season default', async () => {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Suggested' } } as never);
    vi.mocked(api.startSession).mockResolvedValue(saved.session);
    mount('/student/study?seasonId=season');
    expect(await screen.findByRole('heading', { name: 'Choose your training' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('start-learn'));
    await waitFor(() => expect(api.startSession).toHaveBeenCalledWith('season', 'Practice', expect.objectContaining({ clientStartId: expect.any(String) }), 'Pbe'));
    expect(api.nextCard).not.toHaveBeenCalled();
});

// --- PBE Review entry redesign ---
function mockSuggestedToday() {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Suggested' } } as never);
}
function dueProgress() {
    const yesterday = new Date(Date.now() - 86400000).toISOString();
    return {
        seasonId: 'season', seasonName: 'Season', seasonStatus: 'Active', pbeEnabled: true, assignments: [],
        masteredCount: 0, reviewDueCount: 2, attemptCount: 2,
        mastery: [
            { knowledgeUnitId: 'k1', title: 'John 3:16', level: 'Strong', exactWordingScore: 90, recognitionScore: 80, reviewDueAtUtc: yesterday },
            { knowledgeUnitId: 'k2', title: 'John 4:1', level: 'Mastered', exactWordingScore: 100, recognitionScore: 100, reviewDueAtUtc: new Date().toISOString() },
        ],
        recentAttempts: [
            { id: 'a1', title: 'John 3:16', activityType: 'MissingWords', isCorrect: false, submittedAnswer: 'x', evaluationResult: 'Miss', createdAtUtc: yesterday },
        ],
    };
}
it('opens the review entry with the due-practice identity and visible review rules', async () => {
    mockSuggestedToday();
    vi.mocked(api.progress).mockResolvedValue(dueProgress() as never);
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    expect(await screen.findByText('Review · due practice')).toBeInTheDocument();
    // R1: the review entry is pre-session — the single-bar session chrome
    // must not engage until a session actually starts.
    expect(document.querySelector('[data-session-active]')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Protect what you’ve learned' })).toBeInTheDocument();
    const rules = within(screen.getByRole('list', { name: 'Review rules' })).getAllByRole('listitem');
    expect(rules.map(rule => rule.textContent)).toEqual(['Untimed', 'Immediate feedback', 'PBE questions']);
    expect(screen.getByText(/there is no timer/i)).toBeInTheDocument();
    expect(screen.getByText(/feedback right after each answer/i)).toBeInTheDocument();
    expect(api.startSession).not.toHaveBeenCalled();
});
it('lists each due passage with its plain-language return reason', async () => {
    mockSuggestedToday();
    vi.mocked(api.progress).mockResolvedValue(dueProgress() as never);
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    const queue = await screen.findByRole('list', { name: 'Due passages' });
    const items = within(queue).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    const count = document.querySelector('.pbe-review-count');
    expect(count).toHaveTextContent('2');
    expect(count).toHaveTextContent('passages due');
    expect(within(items[0]).getByText('John 3:16')).toBeInTheDocument();
    expect(within(items[0]).getByText('Recent miss')).toBeInTheDocument();
    expect(within(items[0]).getByText(/last practiced yesterday · last score 90%/)).toBeInTheDocument();
    expect(within(items[0]).getByText('Retry')).toBeInTheDocument();
    expect(within(items[1]).getByText('John 4:1')).toBeInTheDocument();
    expect(within(items[1]).getByText('Review window reached')).toBeInTheDocument();
    expect(within(items[1]).getByText(/last score 100%/)).toBeInTheDocument();
    expect(within(items[1]).getByText('Scheduled')).toBeInTheDocument();
});
it('starts due reviews from the single entry action instead of on mount', async () => {
    mockSuggestedToday();
    vi.mocked(api.progress).mockResolvedValue(dueProgress() as never);
    vi.mocked(api.startSession).mockResolvedValue(saved.session);
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    const start = await screen.findByRole('button', { name: 'Start due reviews' });
    expect(api.startSession).not.toHaveBeenCalled();
    fireEvent.click(start);
    await waitFor(() => expect(api.startSession).toHaveBeenCalledWith('season', 'Review', expect.objectContaining({ clientStartId: expect.any(String) }), 'Pbe'));
    expect(await screen.findByTestId('challenge-card')).toBeVisible();
});
it('shows the honest caught-up state with a disabled start when nothing is due', async () => {
    mockSuggestedToday();
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    expect(await screen.findByRole('heading', { name: 'You’ve all caught up' })).toBeInTheDocument();
    const start = screen.getByRole('button', { name: 'Nothing due to review' });
    expect(start).toBeDisabled();
    fireEvent.click(start);
    expect(api.startSession).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Start due reviews' })).not.toBeInTheDocument();
    expect(screen.getByText(/Review will become available again when a passage reaches its next review window/)).toBeInTheDocument();
    expect(screen.getByText(/Choose Learn for today’s assigned material/)).toBeInTheDocument();
});
it('explains when no PBE questions are published instead of offering a start', async () => {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Unavailable', explanation: 'No eligible published questions are available.' } } as never);
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    expect(await screen.findByRole('heading', { name: 'No PBE questions to review' })).toBeInTheDocument();
    expect(screen.getByText(/No eligible published questions are available/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start due reviews' })).not.toBeInTheDocument();
    expect(api.startSession).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Choose Memory' })).toHaveAttribute('href', expect.stringContaining('format=Memory'));
});
it('falls back to the caught-up state when the server reports nothing due at start', async () => {
    mockSuggestedToday();
    vi.mocked(api.progress).mockResolvedValue(dueProgress() as never);
    vi.mocked(api.startSession).mockRejectedValue(new ApiError('No targets are due. Choose Practice.', 409, undefined, 'PBE_NOTHING_DUE'));
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    fireEvent.click(await screen.findByRole('button', { name: 'Start due reviews' }));
    expect(await screen.findByRole('heading', { name: 'You’ve all caught up' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nothing due to review' })).toBeDisabled();
});
it('shows the no-questions state when the server reports no published questions at start', async () => {
    mockSuggestedToday();
    vi.mocked(api.progress).mockResolvedValue(dueProgress() as never);
    vi.mocked(api.startSession).mockRejectedValue(new ApiError('No published questions are available for your assignment.', 409, undefined, 'PBE_COVERAGE_UNAVAILABLE'));
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    fireEvent.click(await screen.findByRole('button', { name: 'Start due reviews' }));
    expect(await screen.findByRole('heading', { name: 'No PBE questions to review' })).toBeInTheDocument();
    // 409 branch: no server explanation is passed down, so the fallback
    // sentence carries the guidance — exactly once.
    const paragraph = document.querySelector('.pbe-review-empty p');
    expect(paragraph?.textContent).toBe('No questions are ready for this yet. Ask your coach to add questions for this season — or switch to Memory to keep practicing.');
    expect(paragraph?.textContent?.match(/ask your coach/gi)).toHaveLength(1);
});
it('renders the coach guidance exactly once when the server explanation already carries it', async () => {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Unavailable', explanation: 'No published PBE questions are available for your assignment. Ask your coach to add questions, or choose Memory.' } } as never);
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    expect(await screen.findByRole('heading', { name: 'No PBE questions to review' })).toBeInTheDocument();
    const paragraph = document.querySelector('.pbe-review-empty p');
    expect(paragraph?.textContent).toBe('No published PBE questions are available for your assignment. Ask your coach to add questions, or choose Memory.');
    expect(paragraph?.textContent?.match(/ask your coach/gi)).toHaveLength(1);
});
it('appends the coach guidance exactly once when the explanation does not carry it', async () => {
    vi.spyOn(trainingApi, 'today').mockResolvedValue({ format: 'Pbe', seasonId: 'season', seasonName: 'Season', mission: { status: 'Unavailable', explanation: 'No eligible published questions are available.' } } as never);
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    expect(await screen.findByRole('heading', { name: 'No PBE questions to review' })).toBeInTheDocument();
    const paragraph = document.querySelector('.pbe-review-empty p');
    expect(paragraph?.textContent).toBe('No eligible published questions are available. Ask your coach to add questions for this season — or switch to Memory to keep practicing.');
    expect(paragraph?.textContent?.match(/ask your coach/gi)).toHaveLength(1);
});
it('caps the entry queue at the daily mission set of 8, earliest due first', async () => {
    mockSuggestedToday();
    const base = Date.now() - 10 * 86400000;
    const mastery = Array.from({ length: 10 }, (_, i) => ({ knowledgeUnitId: `k${i + 1}`, title: `Passage ${i + 1}`, level: 'Strong', exactWordingScore: 90, recognitionScore: 80, reviewDueAtUtc: new Date(base + i * 86400000).toISOString() }));
    vi.mocked(api.progress).mockResolvedValue({ seasonId: 'season', seasonName: 'Season', seasonStatus: 'Active', pbeEnabled: true, assignments: [], masteredCount: 0, reviewDueCount: 8, attemptCount: 0, mastery, recentAttempts: [] } as never);
    mount('/student/study?seasonId=season&format=Pbe&mode=Review');
    const queue = await screen.findByRole('list', { name: 'Due passages' });
    const items = within(queue).getAllByRole('listitem');
    expect(items).toHaveLength(8);
    expect(within(items[0]).getByText('Passage 1')).toBeInTheDocument();
    expect(within(items[7]).getByText('Passage 8')).toBeInTheDocument();
    expect(document.querySelector('.pbe-review-count')).toHaveTextContent('8');
});
// --- B2: per-part word-diff feedback ---
it('highlights missed and extra words per part while keeping points and the expected text readable', async () => {
    vi.mocked(api.submitPbeAttempt).mockResolvedValue({ ...result, expectedParts: ['Alpha brave Charlie', 'Beta'], sourceEvidence: 'Alpha brave Charlie and Beta' });
    mount('/student/study?sessionId=pbe-session');
    fireEvent.change(await screen.findByLabelText('Answer 1'), { target: { value: 'Alpha Charlie extra' } });
    fireEvent.change(screen.getByLabelText('Answer 2'), { target: { value: 'Beta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    const feedback = await screen.findByTestId('challenge-feedback');
    expect(await within(feedback).findByText('1 / 2 points')).toBeInTheDocument();
    const part = within(feedback).getByTestId('pbe-part-feedback-0');
    expect(part.querySelector('.diff-missed')?.textContent).toBe('brave');
    expect(part.querySelector('.diff-extra')?.textContent).toBe('extra');
    expect(part).toHaveTextContent('Alpha brave Charlie');
    expect(part).toHaveTextContent(/1 missed word is underlined/);
    expect(part).toHaveTextContent(/1 extra word is struck through/);
    expect(part).toHaveTextContent('Part 1 · 1 point');
    expect(within(feedback).getByTestId('pbe-part-feedback-1')).toHaveTextContent('Part 2 · 1 point');
    expect(screen.getByTestId('feedback-source')).toHaveTextContent('Alpha brave Charlie and Beta');
    expect(feedback).toHaveTextContent('Practice with assistance saved.');
});
it('renders the spelling treatment and callout for a spelling near-miss', async () => {
    vi.mocked(api.submitPbeAttempt).mockResolvedValue({ ...result, expectedParts: ['baptized by him', 'Beta'], sourceEvidence: 'baptized by him and Beta' });
    mount('/student/study?sessionId=pbe-session');
    fireEvent.change(await screen.findByLabelText('Answer 1'), { target: { value: 'baptised by him' } });
    fireEvent.change(screen.getByLabelText('Answer 2'), { target: { value: 'Beta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    const feedback = await screen.findByTestId('challenge-feedback');
    const part = within(feedback).getByTestId('pbe-part-feedback-0');
    const spelling = [...part.querySelectorAll('.diff-spelling')].map(node => node.textContent);
    expect(spelling).toContain('baptized');
    expect(spelling).toContain('baptised');
    expect(part).toHaveTextContent('Spelling: you wrote “baptised” for “baptized” — a spelling slip, not a wrong word; in PBE a misspelling can still earn credit.');
    expect(part.querySelector('.diff-missed')).not.toBeInTheDocument();
    expect(part.querySelector('.diff-extra')).not.toBeInTheDocument();
});
it('renders an unanswered part plainly with a No answer state instead of an all-missed diff', async () => {
    mount('/student/study?sessionId=pbe-session');
    fireEvent.change(await screen.findByLabelText('Answer 1'), { target: { value: 'Alpha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    const feedback = await screen.findByTestId('challenge-feedback');
    const part = within(feedback).getByTestId('pbe-part-feedback-1');
    expect(part).toHaveTextContent('Beta');
    expect(part).toHaveTextContent('No answer — this part earned no points.');
    expect(part.querySelector('.diff-missed')).not.toBeInTheDocument();
    expect(part.querySelector('.diff-extra')).not.toBeInTheDocument();
    expect(part.querySelector('.diff-spelling')).not.toBeInTheDocument();
});
it('still starts rehearsal automatically without a review entry screen', async () => {
    mockSuggestedToday();
    vi.mocked(api.startSession).mockResolvedValue(saved.session);
    mount('/student/study?seasonId=season&format=Pbe&mode=Simulation');
    await waitFor(() => expect(api.startSession).toHaveBeenCalledWith('season', 'Simulation', expect.objectContaining({ clientStartId: expect.any(String) }), 'Pbe'));
    expect(screen.queryByRole('heading', { name: 'Protect what you’ve learned' })).not.toBeInTheDocument();
});

it('KRONO-4 Task 9: with Hear the answer on, the untimed reveal speaks the expected answer once', async () => {
    const { hearAnswer } = await import('../study/pbeSpeech');
    vi.mocked(hearAnswer).mockClear();
    localStorage.setItem('erudoza:hear-answer', '1');
    mount('/student/study?sessionId=pbe-session&format=Memory');
    fireEvent.change(await screen.findByLabelText('Answer 1'), { target: { value: 'Alpha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    await screen.findByText('1 / 2 points');
    await waitFor(() => expect(hearAnswer).toHaveBeenCalledTimes(1));
    expect(hearAnswer).toHaveBeenCalledWith('GEN 1:1. Alpha. Beta');
    localStorage.removeItem('erudoza:hear-answer');
});

it('KRONO-4 Task 9: with the preference off (the default), the reveal stays silent', async () => {
    const { hearAnswer } = await import('../study/pbeSpeech');
    vi.mocked(hearAnswer).mockClear();
    localStorage.removeItem('erudoza:hear-answer');
    mount('/student/study?sessionId=pbe-session&format=Memory');
    fireEvent.change(await screen.findByLabelText('Answer 1'), { target: { value: 'Alpha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check answer' }));
    await screen.findByText('1 / 2 points');
    expect(screen.getByRole('button', { name: 'Hear the answer' })).toHaveAttribute('aria-pressed', 'false');
    expect(hearAnswer).not.toHaveBeenCalled();
});
