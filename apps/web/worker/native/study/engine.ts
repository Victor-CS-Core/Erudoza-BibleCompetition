/* eslint-disable no-control-regex -- Exact .NET whitespace parity includes tab through carriage return. */
/** Pure ports of the five registered .NET study providers. IDs and timestamps belong to the session service. */
export type ActivityType = 'MissingWords' | 'VerseBuilder' | 'ReferenceMatch' | 'WhatComesNext' | 'TrueFalse';
export type AnswerMode = 'ExactText' | 'ShortFact' | 'SelectedChoice' | 'OrderedSequence';
export type StudyMode = 'Practice' | 'Review' | 'Simulation';
export interface SourceUnit { id: string; citationLabel: string; canonicalText: string }
export interface RuleProfile { studyAllowMultipleChoice: boolean; simulationAllowMultipleChoice: boolean; simulationAllowTrueFalse: boolean; trueFalseMaxRatio?: number }
export type MemoryEvidenceProfile = 'memory-cued-v3' | 'memory-honor-v2';
export type ClozeDensity = 'some' | 'most' | 'every';
export interface ActivityRequest { generatorVersion?: string; evidenceProfile?: MemoryEvidenceProfile; clozeDensity?: ClozeDensity; sourceUnit: SourceUnit; knowledgeUnitId: string; knowledgeUnitKind?: string; sessionId: string; sequence: number; difficulty: number; mode: StudyMode; ruleProfile: RuleProfile; nextSourceUnit?: SourceUnit | null; nextKnowledgeUnitId?: string | null; alternateSourceUnit?: SourceUnit | null; distractorCitations?: string[]; /** Words drawn from same-book/same-chapter verses, used to build TrueFalse false statements by single-word substitution in the target verse. */ trueFalseWordPool?: string[]; usedActivityTypes?: string[]; targetCardCount?: number }
export interface Token { text: string; hidden: boolean; index: number }
export interface Payload { generatorVersion?: string; evidenceProfile?: MemoryEvidenceProfile; clozeDensity?: ClozeDensity; clozeCapped?: boolean; citation: string; prompt: string; tokens: Token[]; difficulty: number; choices?: string[] | null }
export interface AnswerKey { canonicalAnswer: string; hiddenWords?: string[] | null }
export interface GeneratedActivity { activityType: ActivityType; providerType: string; answerMode: AnswerMode; evaluatorVersion: string; payload: Payload; answerKey: AnswerKey; sourceUnitId: string; knowledgeUnitId: string; answerSourceUnitId?: string }
export const EVALUATOR_VERSION = 'partial-credit-v1';
/** How many times a Fill in the Blank card's blank pattern may be re-dealt
 * (Shuffle blanks) before the pattern locks. Bounded so cycling patterns
 * cannot walk the whole verse into view; see study.card.reblank. */
export const BLANK_SHUFFLE_LIMIT = 3;
export const MASTERY_VERSION = 'v3-partial-credit';
/** The skill-evidence version that preceded v3. Records stamped with it are
 * still scored records (the study writer resets one only when that verse is
 * practiced again); consumers must count BOTH versions. Filtering on either
 * string alone silently zeroes badges, honors and picker counts for every
 * learner stamped with the other one. */
export const PRIOR_MASTERY_VERSION = 'v2-skill-evidence';
export const isScoredMasteryVersion = (version?: string | null) => version === MASTERY_VERSION || version === PRIOR_MASTERY_VERSION;
// Seeded System.Random uses the compatibility subtractive generator (not unseeded xoshiro).
export class DotNetRandom {
 private values = new Array<number>(56).fill(0); private nextIndex = 0; private nextPrime = 21;
 constructor(seed: number) { const subtraction=seed===-2147483648?2147483647:Math.abs(seed|0); let mj=161803398-subtraction; this.values[55]=mj; let mk=1; for(let i=1;i<55;i++){const ii=21*i%55;this.values[ii]=mk;mk=(mj-mk)|0;if(mk<0)mk+=2147483647;mj=this.values[ii];}for(let k=1;k<5;k++)for(let i=1;i<56;i++){this.values[i]=(this.values[i]-this.values[1+(i+30)%55])|0;if(this.values[i]<0)this.values[i]+=2147483647;} }
 next(){if(++this.nextIndex>=56)this.nextIndex=1;if(++this.nextPrime>=56)this.nextPrime=1;let result=(this.values[this.nextIndex]-this.values[this.nextPrime])|0;if(result===2147483647)result--;if(result<0)result+=2147483647;this.values[this.nextIndex]=result;return result;}
}
function guidBytes(id:string){if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw new Error('A GUID is required for the deterministic seed.');const bytes=id.replaceAll('-','').match(/../g)!.map(x=>parseInt(x,16));return [3,2,1,0,5,4,7,6,8,9,10,11,12,13,14,15].map(i=>bytes[i]);}
export function stableSeed(sourceUnitId:string,sessionId:string,sequence:number){let hash=2166136261;for(const value of [...guidBytes(sourceUnitId),...guidBytes(sessionId)])hash=Math.imul(hash^value,16777619);return Math.imul(hash^sequence,16777619);}
function shuffle<T>(items:T[],seed:number){const random=new DotNetRandom(seed);return items.map((value,index)=>({value,index,key:random.next()})).sort((a,b)=>a.key-b.key||a.index-b.index).map(x=>x.value);}
/** Fisher-Yates shuffle with an injectable random source (crypto randomness by
 * default) so Practice decks can be drawn in random, PBE-style order while
 * tests seed deterministic permutations. Returns a new array. */
export function shuffleRandom<T>(items:readonly T[],random:()=>number=()=>{const b=new Uint32Array(1);crypto.getRandomValues(b);return b[0]/4294967296;}):T[]{const out=[...items];for(let i=out.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;}
function trimDotNet(text:string){return text.replace(/^[\u0009-\u000d\u0085\p{Z}]+|[\u0009-\u000d\u0085\p{Z}]+$/gu,'');}
function words(text:string,trim=true){return text.split(' ').map(x=>trim?trimDotNet(x):x).filter(Boolean);}
export function normalizeDifficulty(value:unknown):1|3|5 {if(value===1||value==='Foundation')return 1;if(value===3||value==='Standard')return 3;if(value===5||value==='Advanced')return 5;throw new Error('Choose Foundation, Standard, or Advanced.');}
function choicesAllowed(r:ActivityRequest){return r.difficulty<5 && (r.distractorCitations??[]).some(c=>c!==r.sourceUnit.citationLabel) && (r.mode==='Simulation'?r.ruleProfile.simulationAllowMultipleChoice:r.ruleProfile.studyAllowMultipleChoice);}
export function eligibleActivities(r:ActivityRequest):ActivityType[]{if(r.knowledgeUnitKind&&r.knowledgeUnitKind!=='ExactVerseText')return [];const types:ActivityType[]=['MissingWords'];if(words(r.sourceUnit.canonicalText,false).length>=4)types.push('VerseBuilder');types.push('ReferenceMatch');if(r.mode!=='Review'&&r.nextSourceUnit&&r.nextKnowledgeUnitId)types.push('WhatComesNext');if(r.difficulty<5&&(r.mode!=='Simulation'||r.ruleProfile.simulationAllowTrueFalse&&(r.usedActivityTypes??[]).filter(t=>t==='TrueFalse').length<Math.floor(Math.max(1,r.targetCardCount??8)*(r.ruleProfile.trueFalseMaxRatio??0.1)+1e-9)))types.push('TrueFalse');return types;}
export function chooseActivity(eligible:ActivityType[],used:string[],sequence:number):ActivityType|null {if(!eligible.length)return null;if(sequence===1)return eligible.find(t=>t==='MissingWords')??eligible[0];return [...eligible].sort((a,b)=>used.filter(x=>x===a).length-used.filter(x=>x===b).length+0 || Number(used.at(-1)===a)-Number(used.at(-1)===b))[0];}
export function generateActivity(type:ActivityType,r:ActivityRequest):GeneratedActivity {
 const unit=r.sourceUnit, difficulty=r.difficulty, seed=stableSeed(unit.id,r.sessionId,r.sequence);
 const payload:Payload={citation:unit.citationLabel,prompt:'',tokens:[],difficulty,...(r.generatorVersion?{generatorVersion:r.generatorVersion,evidenceProfile:r.evidenceProfile}:{})};let canonicalAnswer=unit.canonicalText;let hiddenWords:string[]|undefined;let answerMode:AnswerMode='ExactText';let knowledgeUnitId=r.knowledgeUnitId;let answerSourceUnitId:string|undefined;
 switch(type){
 case 'MissingWords': {if(!trimDotNet(unit.canonicalText))throw new Error('Missing Words requires the assigned verse text.');const tokens=words(unit.canonicalText).map((text,index)=>({text,hidden:false,index}));const d=Math.max(1,Math.min(5,difficulty));const count=d===1?Math.max(1,Math.floor(tokens.length/8)):d===2?Math.max(2,Math.floor(tokens.length/6)):d===3?Math.max(3,Math.floor(tokens.length/4)):d===4?Math.max(4,Math.floor(tokens.length/2)):Math.max(1,tokens.length-1);let hideable=tokens.filter(t=>/\p{L}/u.test(t.text)&&t.text.length>2);if(!hideable.length)hideable=tokens;const eligibleCount=hideable.length;const cuedCap=eligibleCount<=1?eligibleCount:Math.min(eligibleCount-1,Math.max(1,Math.ceil(eligibleCount*0.7)));let hiddenCount=count,clozeCapped=false;if(r.generatorVersion==='memory-v3'){if(r.clozeDensity){/* KRONO-4 Task 5: density bands over the hideable denominator (some 25-40%, most 55-70%, every 100%). On tiny verses the band edges collide; the band floor wins. Warmup (cued) sessions cap the result at the cued formula — density never switches the session's evidence profile. */const bandOf=(lo:number,hi:number,target:number)=>{const low=Math.ceil(eligibleCount*lo),high=Math.floor(eligibleCount*hi);return Math.max(low,Math.min(Math.max(high,low),target));};const wanted=r.clozeDensity==='every'?eligibleCount:r.clozeDensity==='some'?bandOf(0.25,0.4,Math.round(eligibleCount/3)):bandOf(0.55,0.7,Math.round(eligibleCount*5/8));const asked=Math.max(1,Math.min(eligibleCount,wanted));if(r.evidenceProfile==='memory-cued-v3'){hiddenCount=Math.min(asked,cuedCap);clozeCapped=asked>cuedCap;}else hiddenCount=asked;payload.clozeDensity=r.clozeDensity;payload.clozeCapped=clozeCapped;}else if(r.evidenceProfile==='memory-cued-v3')hiddenCount=cuedCap;}const indices=new Set(shuffle(hideable,seed).slice(0,hiddenCount).map(t=>t.index));payload.tokens=tokens.map(t=>({...t,hidden:indices.has(t.index)}));hiddenWords=payload.tokens.filter(t=>t.hidden).map(t=>t.text);canonicalAnswer=hiddenWords.join(' ');payload.prompt=payload.tokens.map(t=>t.hidden?'____':t.text).join(' ');break;}
 case 'VerseBuilder': {const list=words(unit.canonicalText);if(list.length<4)throw new Error('Verse Builder needs a verse with at least four words.');const baseChunkSize=difficulty<=1?Math.min(4,Math.max(2,Math.floor(list.length/2))):difficulty>=5?1:2;let size=r.generatorVersion==='memory-v3'?Math.max(baseChunkSize,Math.ceil(list.length/12)):baseChunkSize;/* Foundation floor: a verse of 6+ words always yields at least 3 chunks, so the card is never a two-chunk coin flip. Shorter verses keep the current sizing — 3 meaningful chunks cannot be cut from them. */if(difficulty<=1&&list.length>=6)size=Math.min(size,Math.ceil(list.length/3));const chunks:string[]=[];for(let i=0;i<list.length;i+=size)chunks.push(list.slice(i,i+size).join(' '));payload.tokens=shuffle(chunks,seed).map((text,index)=>({text,index,hidden:false}));payload.prompt='Build the verse in the correct order.';answerMode='OrderedSequence';break;}
 case 'ReferenceMatch': {canonicalAnswer=unit.citationLabel;const allowed=choicesAllowed(r);const seen=new Set<string>();const choices=[unit.citationLabel,...(r.distractorCitations??[]).filter(c=>c.toLowerCase()!==unit.citationLabel.toLowerCase())].filter(c=>{const key=c.toLowerCase();if(seen.has(key))return false;seen.add(key);return true;});payload.choices=allowed&&choices.length>1?shuffle(choices.slice(0,difficulty<=1?2:4),seed):null;payload.prompt='Match the assigned Scripture to its reference.';answerMode=allowed?'SelectedChoice':'ShortFact';break;}
 case 'TrueFalse': {let statement=unit.canonicalText;let expected=unit.canonicalText;/* False statements (odd seed, as before) are built by altering the target
   verse itself: one content word (letters, length > 2) is swapped for a
   different word from the same book/chapter pool, chosen with the card's
   seed. A wholly different verse was too easy to spot. At Foundation the
   statement is only the first 4 words, so the altered word must sit inside
   them. When no alteration is possible (no alterable word in range, or no
   differing pool word), fall back to the previous behavior: the alternate
   verse's text (routes picks the closest same-chapter source for it). */
  if(seed%2!==0){const targetWords=words(unit.canonicalText,false);const range=difficulty<=1?Math.min(4,targetWords.length):targetWords.length;const positions=targetWords.map((text,index)=>({text,index})).filter(w=>w.index<range&&/\p{L}/u.test(w.text)&&w.text.length>2);const pool=[...(r.trueFalseWordPool??[])];let altered:string|null=null;for(const candidate of shuffle(positions,seed)){const replacement=shuffle(pool,seed).find(word=>normalizeText(word).length>0&&normalizeText(word)!==normalizeText(candidate.text));if(replacement!==undefined){const copy=[...targetWords];copy[candidate.index]=replacement;altered=copy.join(' ');break;}}
   if(altered!==null)statement=altered;else if(r.alternateSourceUnit)statement=r.alternateSourceUnit.canonicalText;}
  if(difficulty<=1){statement=words(statement,false).slice(0,4).join(' ');expected=words(expected,false).slice(0,4).join(' ');}canonicalAnswer=statement===expected?'True':'False';payload.prompt=`According to ${unit.citationLabel}, is this ${difficulty<=1?'the beginning of the verse':'the verse'}? ${statement}`;answerMode='ShortFact';break;}
 case 'WhatComesNext': {if(!r.nextSourceUnit||!r.nextKnowledgeUnitId)throw new Error('What Comes Next requires an assigned next verse.');const list=words(r.nextSourceUnit.canonicalText,false), support=r.mode!=='Simulation';canonicalAnswer=difficulty<=1&&support?list.slice(0,4).join(' '):r.nextSourceUnit.canonicalText;let instruction=difficulty<=1&&support?`Write the first ${Math.min(4,list.length)} words of the next verse.`:'Write the full next verse.';if(difficulty===3&&support&&list.length)instruction+=` It starts with: ${list[0]}`;payload.prompt=`What comes next after ${unit.citationLabel}? ${instruction}`;knowledgeUnitId=r.nextKnowledgeUnitId;answerSourceUnitId=r.nextSourceUnit.id;break;}
 default: throw new Error('Unknown activity.');
 }
 return {activityType:type,providerType:`${type}ActivityProvider`,answerMode,evaluatorVersion:EVALUATOR_VERSION,payload,answerKey:{canonicalAnswer,...(hiddenWords?{hiddenWords}:{})},sourceUnitId:unit.id,knowledgeUnitId,...(answerSourceUnitId?{answerSourceUnitId}:{})};
}
export function normalizeText(value:string|null|undefined){return Array.from(value??'').map(ch=>{const lower=ch.toLowerCase();return lower.length===ch.length?lower:ch;}).join('').replace(/[.,;:!?"'“”‘’]/g,'').replace(/[\u0009-\u000d\u0085\p{Z}]+/gu,' ').replace(/^ +| +$/g,'');}
/** Token position accuracy: the share of canonical tokens reproduced in the right
    position. Powers partial credit for ordering and recall activities. */
function tokenScore(submitted:string,canonical:string){const submittedTokens=submitted.split(' ').filter(Boolean),canonicalTokens=canonical.split(' ').filter(Boolean);if(!canonicalTokens.length)return submittedTokens.length?0:100;let hits=0;for(let i=0;i<canonicalTokens.length;i++)if(submittedTokens[i]===canonicalTokens[i])hits++;return Math.round(hits/Math.max(submittedTokens.length,canonicalTokens.length)*100);}
export interface ScoredAnswer { isCorrect:boolean;score:number;evaluationCode:'ExactMatch'|'PartialMatch'|'Incorrect';normalizedSubmitted:string;normalizedCanonical:string;evaluatorVersion:string }
/** Grades an answer with per-activity partial credit. `isCorrect` stays a strict
    exact-match verdict (it drives XP, quests, and session accuracy); `score` is the
    0–100 credit the attempt earned. Word-order activities (Missing Words, Verse
    Builder, What Comes Next) earn proportional credit for correct tokens in place;
    ReferenceMatch and TrueFalse stay binary — a wrong reference or verdict is wrong. */
export function evaluateAnswer(submitted:string,canonical:string,activityType:ActivityType='MissingWords',answerMode:AnswerMode='ExactText'):ScoredAnswer{const normalizedSubmitted=normalizeText(submitted),normalizedCanonical=normalizeText(canonical),isCorrect=normalizedSubmitted===normalizedCanonical;let score=isCorrect?100:0;if(!isCorrect){if(activityType==='MissingWords'&&answerMode==='ExactText')score=tokenScore(normalizedSubmitted,normalizedCanonical);else if(activityType==='VerseBuilder'&&answerMode==='OrderedSequence'||activityType==='WhatComesNext')score=tokenScore(normalizedSubmitted,normalizedCanonical);}return {isCorrect,score,evaluationCode:isCorrect?'ExactMatch':score>=50?'PartialMatch':'Incorrect',normalizedSubmitted,normalizedCanonical,evaluatorVersion:EVALUATOR_VERSION};}
/** Optional token-ID adapter. Existing HTTP API submits joined text; identical repeated words are interchangeable there. */
export function evaluateOrderedTokens(card:GeneratedActivity,indices:number[]){const tokens=card.payload.tokens;const valid=indices.length===tokens.length&&new Set(indices).size===indices.length&&indices.every(i=>tokens.some(t=>t.index===i));const result=evaluateAnswer(indices.map(i=>tokens.find(t=>t.index===i)?.text??'').join(' '),card.answerKey.canonicalAnswer,card.activityType,card.answerMode);return valid?result:{...result,isCorrect:false,score:0,evaluationCode:'Incorrect'};}
export interface MasteryScores { recognition:number;exactWording:number;reference:number;sequence:number;factualRecall:number;level:'Unseen'|'Learning'|'Review'|'Strong'|'Mastered' }
/** The credit an attempt earned: the strict exact-match verdict plus its 0–100 score. */
export interface AttemptCredit { isCorrect:boolean;score:number }
export function applyMastery(current:MasteryScores,credit:AttemptCredit,hintsUsed:boolean,activityType:string,answerMode:AnswerMode='ExactText',difficulty=3,evidenceProfile?:MemoryEvidenceProfile):MasteryScores {const bound=(n:number)=>Math.max(0,Math.min(100,n));const score=Math.max(0,Math.min(100,credit.score));const next={...current,recognition:bound(current.recognition+(credit.isCorrect?hintsUsed?4:10:-2))};
/* Exact answers keep the historical +18 / -6 deltas. Partial credit scales the skill
   delta linearly from -6 (blank) to +18 (exact); hints halve a partial gain. */
const scaled=Math.round(-6+score/100*24);const delta=credit.isCorrect?hintsUsed?0:18:score<=0?-6:hintsUsed?Math.round(scaled/2):scaled;if(answerMode!=='SelectedChoice'){if(activityType==='MissingWords'&&answerMode==='ExactText'){const ceiling=Math.min(evidenceProfile==='memory-cued-v3'?70:100,difficulty>=3?100:70);next.exactWording=credit.isCorrect?Math.max(next.exactWording,Math.min(ceiling,bound(next.exactWording+delta))):bound(next.exactWording+delta);}else if(activityType==='ReferenceMatch')next.reference=bound(next.reference+delta);else if(activityType==='WhatComesNext'||activityType==='VerseBuilder')next.sequence=bound(next.sequence+delta);else if(activityType==='ShortAnswer')next.factualRecall=bound(next.factualRecall+delta);}
/* The level weighs every skill with evidence, not just exact wording and recognition:
   a weak sequence or reference score now blocks Mastered and Strong. factualRecall is
   intentionally excluded — no registered activity feeds it (see PROGRESS.md). */
const evidenced=[next.exactWording,next.recognition,next.reference,next.sequence].filter(s=>s>0);const weakest=evidenced.length?Math.min(...evidenced):0;next.level=next.exactWording>=80&&next.recognition>=70&&weakest>=60?'Mastered':next.exactWording>=55&&weakest>=40?'Strong':evidenced.length>0?'Review':'Learning';return next;}
export type ScoredSkillKey='recognition'|'exactWording'|'reference'|'sequence'|'factualRecall';
/** The mastery skill an attempt actually moves. Mirrors the branches in applyMastery so the
    result screen never reports a score the activity did not evaluate. */
export function scoredSkill(activityType:string,answerMode:AnswerMode='ExactText'):{key:ScoredSkillKey;label:string}{
 if(activityType==='MissingWords'&&answerMode==='ExactText')return {key:'exactWording',label:'Exact wording'};
 if(answerMode!=='SelectedChoice'){
  if(activityType==='ReferenceMatch')return {key:'reference',label:'Reference'};
  if(activityType==='WhatComesNext'||activityType==='VerseBuilder')return {key:'sequence',label:'Sequence'};
  if(activityType==='ShortAnswer')return {key:'factualRecall',label:'Factual recall'};
 }
 return {key:'recognition',label:'Recognition'};
}
/** Graduated review: exact recall stretches 1 → 3 → 7 → 14 → 30 days with each
    consecutive exact answer; a near-miss (score ≥ 50) returns tomorrow;
    anything weaker is due immediately. */
export function nextReview(nowUtc:string,score=100,streak=0){const day=86400000;const interval=score>=100?[1,3,7,14,30][Math.min(Math.max(streak,1)-1,4)]*day:score>=50?day:0;return new Date(Date.parse(nowUtc)+interval).toISOString();}
export function toCardDto(card:GeneratedActivity,metadata:{id:string;sessionId:string;sequence:number;total:number},source:SourceUnit,showCitation=true,exposeDebug=false){let prompt=card.activityType==='ReferenceMatch'?source.canonicalText:card.payload.prompt;if(card.activityType==='WhatComesNext')prompt+=` ${source.canonicalText}`;if(!showCitation)prompt=prompt.replaceAll(source.citationLabel,'the assigned passage');return {...metadata,generatorVersion:card.payload.generatorVersion,evidenceProfile:card.payload.evidenceProfile,activityType:card.activityType,citation:showCitation&&card.activityType!=='ReferenceMatch'?source.citationLabel:'Assigned passage',prompt,tokens:card.payload.tokens.map(t=>({display:t.hidden?'____':t.text,hidden:t.hidden,index:t.index})),choices:card.payload.choices?.length?card.payload.choices:null,debugAnswer:exposeDebug?card.answerKey.canonicalAnswer:null};}
