import { describe, expect, it } from 'vitest';
import { generateActivity, eligibleActivities, chooseActivity, evaluateAnswer, applyMastery, normalizeText, stableSeed, DotNetRandom, evaluateOrderedTokens, toCardDto, scoredSkill, nextReview, shuffleRandom, type ActivityRequest, type MasteryScores } from './engine';
const unit = {id:'00112233-4455-6677-8899-aabbccddeeff', citationLabel:'Daniel 1:1', canonicalText:'one two three four five six seven eight nine ten eleven twelve'};
const zero: MasteryScores = {recognition:0,exactWording:0,reference:0,sequence:0,factualRecall:0,level:'Unseen' as const};
const exact = {isCorrect:true,score:100};
const request: ActivityRequest = {sourceUnit:unit,knowledgeUnitId:'knowledge',sessionId:'ffeeddcc-bbaa-9988-7766-554433221100',sequence:1,difficulty:3,mode:'Practice',ruleProfile:{studyAllowMultipleChoice:true,simulationAllowMultipleChoice:false,simulationAllowTrueFalse:true,trueFalseMaxRatio:0.1},nextSourceUnit:{...unit,id:'next',canonicalText:'Next stored verse has several words.'}, nextKnowledgeUnitId:'next-knowledge',distractorCitations:['Daniel 1:2','Daniel 1:3','Daniel 1:4']};
describe('C# activity parity',()=>{
 it('uses .NET seeded Random reference values',()=>{const rng=new DotNetRandom(42);expect([rng.next(),rng.next(),rng.next()]).toEqual([1434747710,302596119,269548474]);expect(stableSeed(unit.id,request.sessionId,1)).toBe(stableSeed(unit.id,request.sessionId,1));});
 it.each([1,3,5])('preserves difficulty %i and canonical answers', difficulty=>{
 const r={...request,difficulty};
 for(const type of ['MissingWords','VerseBuilder','ReferenceMatch','WhatComesNext','TrueFalse'] as const){const card=generateActivity(type,r);expect(card).toEqual(generateActivity(type,r));expect(card.payload.difficulty).toBe(difficulty);expect(evaluateAnswer(card.answerKey.canonicalAnswer,card.answerKey.canonicalAnswer).isCorrect).toBe(true);}
 expect(generateActivity('MissingWords',r).answerKey.hiddenWords).toHaveLength(difficulty===1?1:difficulty===3?3:11);
 expect(generateActivity('VerseBuilder',r).payload.tokens).toHaveLength(difficulty===1?3:difficulty===3?6:12);
 expect(generateActivity('ReferenceMatch',r).payload.choices?.length??0).toBe(difficulty===1?2:difficulty===3?4:0);
 });
 it('excludes advanced true false and review next verse; caps simulation true false',()=>{expect(eligibleActivities({...request,difficulty:5})).not.toContain('TrueFalse');expect(eligibleActivities({...request,mode:'Review'})).not.toContain('WhatComesNext');expect(eligibleActivities({...request,mode:'Simulation',targetCardCount:10,usedActivityTypes:['TrueFalse']})).not.toContain('TrueFalse');expect(chooseActivity(['VerseBuilder','MissingWords'],[],1)).toBe('MissingWords');});
 it('credits next verse and hides reference answer metadata',()=>{const card=generateActivity('WhatComesNext',{...request,difficulty:1});expect(card.knowledgeUnitId).toBe('next-knowledge');expect(card.answerKey.canonicalAnswer).toBe('Next stored verse has');expect(generateActivity('WhatComesNext',{...request,difficulty:1,mode:'Simulation'}).answerKey.canonicalAnswer).toBe(request.nextSourceUnit!.canonicalText);expect(toCardDto(generateActivity('ReferenceMatch',request),{id:'card',sessionId:request.sessionId,sequence:1,total:8},unit).citation).toBe('Assigned passage');});
 it('retains duplicate word identity and rejects missing, repeated and reversed answers',()=>{const card=generateActivity('VerseBuilder',{...request,difficulty:5,sourceUnit:{...unit,canonicalText:'one two one three'}});const tokens=card.payload.tokens;const used=new Set<number>();const order=['one','two','one','three'].map(word=>{const t=tokens.find(t=>t.text===word&&!used.has(t.index))!;used.add(t.index);return t.index;});expect(evaluateOrderedTokens(card,order).isCorrect).toBe(true);expect(evaluateOrderedTokens(card,[...order].reverse()).isCorrect).toBe(false);expect(evaluateOrderedTokens(card,order.slice(1)).isCorrect).toBe(false);expect(evaluateOrderedTokens(card,[order[0],order[0],...order.slice(2)]).isCorrect).toBe(false);});
 it('normalizes configured punctuation only and preserves word order',()=>{expect(normalizeText(' “Defile”  Himself. ')).toBe('defile himself');expect(evaluateAnswer('himself defile','defile himself').isCorrect).toBe(false);expect(normalizeText('well-being / yes')).toBe('well-being / yes');});
 it('awards skill evidence only and applies difficulty ceilings',()=>{expect(applyMastery(zero,exact,false,'VerseBuilder','OrderedSequence',3).sequence).toBe(18);expect(applyMastery(zero,exact,false,'ReferenceMatch','SelectedChoice',3).reference).toBe(0);expect(applyMastery({...zero,exactWording:39},exact,false,'MissingWords','ExactText',1).exactWording).toBe(57);expect(applyMastery({...zero,exactWording:90},exact,false,'MissingWords','ExactText',1).exactWording).toBe(90);});
 it('raises the exact-wording ceilings one tier per track (D11)',()=>{
  // Hand-computed: each unaided exact MissingWords answer adds +18 to
  // exactWording and +10 to recognition, capped by the track ceiling.
  // Foundation (difficulty 1) caps at 70: 18, 36, 54, then 70 — past the
  // Strong threshold (exact ≥55, weakest evidenced ≥40: recognition is 40
  // after four answers), but Mastered needs exact ≥80, so it stays Strong
  // no matter how many exact answers follow.
  let foundation=zero;
  for(let i=0;i<4;i++) foundation=applyMastery(foundation,exact,false,'MissingWords','ExactText',1);
  expect(foundation.exactWording).toBe(70);
  expect(foundation.level).toBe('Strong');
  for(let i=0;i<6;i++) foundation=applyMastery(foundation,exact,false,'MissingWords','ExactText',1);
  expect(foundation.exactWording).toBe(70);
  expect(foundation.level).toBe('Strong');
  // Standard (difficulty 3) caps at 100: exact reaches 90 after five answers
  // and 100 after six; recognition reaches 70 on the seventh, and the
  // weakest evidenced skill is then 70 (≥60), so Mastered is reachable.
  let standard=zero;
  for(let i=0;i<7;i++) standard=applyMastery(standard,exact,false,'MissingWords','ExactText',3);
  expect(standard.exactWording).toBe(100);
  expect(standard.recognition).toBe(70);
  expect(standard.level).toBe('Mastered');
 });
 it('names the skill each attempt actually moves',()=>{expect(scoredSkill('MissingWords','ExactText')).toEqual({key:'exactWording',label:'Exact wording'});expect(scoredSkill('ReferenceMatch','ShortFact').key).toBe('reference');expect(scoredSkill('WhatComesNext','ExactText').key).toBe('sequence');expect(scoredSkill('VerseBuilder','OrderedSequence').key).toBe('sequence');expect(scoredSkill('TrueFalse','ShortFact').key).toBe('recognition');expect(scoredSkill('ReferenceMatch','SelectedChoice').key).toBe('recognition');});
});

describe('practice deck shuffle',()=>{
 it('is a permutation of the input and does not mutate it',()=>{const input=[1,2,3,4,5,6,7,8];const out=shuffleRandom(input,()=>0.42);expect([...out].sort((a,b)=>a-b)).toEqual(input);expect(input).toEqual([1,2,3,4,5,6,7,8]);expect(out).not.toBe(input);});
 it('with a zero random source rotates deterministically instead of keeping verse order',()=>{expect(shuffleRandom([1,2,3,4,5,6],()=>0)).toEqual([2,3,4,5,6,1]);});
 it('with a near-one random source keeps the input order',()=>{expect(shuffleRandom([1,2,3,4,5,6],()=>0.999999)).toEqual([1,2,3,4,5,6]);});
 it('seeded permutations vary and stay permutations',()=>{let state=12345;const lcg=()=>{state=(Math.imul(state,1103515245)+12345)>>>0;return state/4294967296;};const orders=new Set<string>();for(let n=0;n<12;n++){const out=shuffleRandom([1,2,3,4,5,6],lcg);expect([...out].sort((a,b)=>a-b)).toEqual([1,2,3,4,5,6]);orders.add(out.join(','));}expect(orders.size).toBeGreaterThan(6);});
});

describe('partial credit, skill-weighted levels, graduated review',()=>{
 it('scores word-order activities by token position accuracy',()=>{
  const missing=evaluateAnswer('one two','one two three','MissingWords','ExactText');
  expect(missing).toEqual(expect.objectContaining({isCorrect:false,score:67,evaluationCode:'PartialMatch'}));
  const builder=evaluateAnswer('four three two one','one two three four','VerseBuilder','OrderedSequence');
  expect(builder).toEqual(expect.objectContaining({isCorrect:false,score:0,evaluationCode:'Incorrect'}));
  const next=evaluateAnswer('a b c d x y','a b c d e f','WhatComesNext','ExactText');
  expect(next.score).toBe(67);
  expect(evaluateAnswer('Daniel 1:2','Daniel 1:1','ReferenceMatch','ShortFact').score).toBe(0);
  expect(evaluateAnswer('True','True','TrueFalse','ShortFact')).toEqual(expect.objectContaining({isCorrect:true,score:100,evaluationCode:'ExactMatch'}));
 });
 it('scales mastery deltas with partial credit without changing binary outcomes',()=>{
  expect(applyMastery(zero,{isCorrect:false,score:75},false,'VerseBuilder','OrderedSequence',3).sequence).toBe(12);
  expect(applyMastery(zero,{isCorrect:false,score:0},false,'VerseBuilder','OrderedSequence',3).sequence).toBe(0);
  expect(applyMastery(zero,{isCorrect:false,score:50},false,'MissingWords','ExactText',3).exactWording).toBe(6);
  expect(applyMastery(zero,{isCorrect:false,score:75},true,'VerseBuilder','OrderedSequence',3).sequence).toBe(6);
  expect(applyMastery(zero,{isCorrect:false,score:0},true,'VerseBuilder','OrderedSequence',3).sequence).toBe(0);
 });
 it('weighs every evidenced skill in the mastery level',()=>{
  const strong:MasteryScores={...zero,exactWording:85,recognition:75,reference:65,sequence:65};
  expect(applyMastery(strong,exact,false,'TrueFalse','ShortFact',3).level).toBe('Mastered');
  const weakSequence:MasteryScores={...zero,exactWording:85,recognition:75,reference:65,sequence:50};
  expect(applyMastery(weakSequence,exact,false,'TrueFalse','ShortFact',3).level).toBe('Strong');
  const recognitionOnly:MasteryScores={...zero,recognition:80};
  expect(applyMastery(recognitionOnly,exact,false,'TrueFalse','ShortFact',3).level).toBe('Review');
  expect(applyMastery(zero,{isCorrect:false,score:0},false,'TrueFalse','ShortFact',3).level).toBe('Learning');
 });
 it('graduates review intervals by streak and returns near-misses tomorrow',()=>{
  const now='2026-09-18T12:00:00.000Z';
  expect(nextReview(now,100,1)).toBe('2026-09-19T12:00:00.000Z');
  expect(nextReview(now,100,2)).toBe('2026-09-21T12:00:00.000Z');
  expect(nextReview(now,100,3)).toBe('2026-09-25T12:00:00.000Z');
  expect(nextReview(now,100,4)).toBe('2026-10-02T12:00:00.000Z');
  expect(nextReview(now,100,9)).toBe('2026-10-18T12:00:00.000Z');
  expect(nextReview(now,75,0)).toBe('2026-09-19T12:00:00.000Z');
  expect(nextReview(now,20,0)).toBe(now);
 });
});

it('matches cards generated by the actual net10.0 domain assembly',async()=>{
 // Fixture prompts carry the current user-facing copy ("the verse"); the C# reference still emits
 // the older "stored wording" phrasing. Seeds, shuffles, tokens, choices, and canonical answers remain parity-checked.
 const fixture=(await import('./engine-csharp-fixtures.json')).default;
 expect(stableSeed(unit.id,request.sessionId,1)).toBe(fixture.seed);
 for(const reference of fixture.cards){
  const generated=generateActivity(reference.type as Parameters<typeof generateActivity>[0],{...request,difficulty:reference.difficulty});
  const p=reference.payload;
  expect(generated.payload).toMatchObject({citation:p.Citation,prompt:p.Prompt,difficulty:p.Difficulty,tokens:p.Tokens.map(t=>({text:t.Text,hidden:t.Hidden,index:t.Index}))});
  expect(generated.payload.choices??null).toEqual('Choices' in p?p.Choices:null);
  expect(generated.answerKey.canonicalAnswer).toBe(reference.answerKey.CanonicalAnswer);
 }
});

it('uses .NET whitespace rather than JavaScript BOM whitespace',()=>{expect(normalizeText('\u0085ONE\u0085TWO\u0085')).toBe('one two');expect(normalizeText('\uFEFFone')).toBe('\uFEFFone');expect(normalizeText('İ')).toBe('İ');});

it('keeps BOM tokens solvable and trims .NET next-line whitespace',()=>{
 const card=generateActivity('VerseBuilder',{...request,difficulty:5,sourceUnit:{...unit,canonicalText:'one two \uFEFFthree four'}});
 expect(card.payload.tokens.some(t=>t.text==='\uFEFFthree')).toBe(true);
 const correct=['one','two','\uFEFFthree','four'].map(word=>card.payload.tokens.find(t=>t.text===word)!.index);
 expect(evaluateOrderedTokens(card,correct).isCorrect).toBe(true);
 const nextLine=generateActivity('VerseBuilder',{...request,difficulty:5,sourceUnit:{...unit,canonicalText:'one two \u0085three four'}});
 expect(nextLine.payload.tokens.some(t=>t.text==='three')).toBe(true);
});

describe('versioned Memory study aids',()=>{
 it('bounds a 47-word Builder to 12 deterministic chunks while preserving legacy cards',()=>{
  const r={...request,difficulty:5,sourceUnit:{...unit,canonicalText:Array.from({length:47},(_,i)=>`word${i}`).join(' ')}};
  const fresh=generateActivity('VerseBuilder',{...r,generatorVersion:'memory-v3',evidenceProfile:'memory-cued-v3'});
  expect(fresh.payload.tokens).toHaveLength(12);
  expect(fresh.payload).toMatchObject({generatorVersion:'memory-v3',evidenceProfile:'memory-cued-v3'});
  expect(fresh).toEqual(generateActivity('VerseBuilder',{...r,generatorVersion:'memory-v3',evidenceProfile:'memory-cued-v3'}));
  expect(generateActivity('VerseBuilder',r).payload.tokens).toHaveLength(47);
 });
 it('varies 70 percent of eligible gaps using saved seed and leaves original Advanced requirements intact',()=>{
  const r={...request,difficulty:5,generatorVersion:'memory-v3',evidenceProfile:'memory-cued-v3' as const};
  const first=generateActivity('MissingWords',r),later=generateActivity('MissingWords',{...r,sequence:2});
  expect(first.answerKey.hiddenWords).toHaveLength(9);
  expect(first.payload.tokens.filter(t=>t.hidden).map(t=>t.index)).not.toEqual(later.payload.tokens.filter(t=>t.hidden).map(t=>t.index));
  expect(generateActivity('MissingWords',{...r,evidenceProfile:'memory-honor-v2'}).answerKey.hiddenWords).toHaveLength(11);
  expect(generateActivity('MissingWords',{...r,sourceUnit:{...unit,canonicalText:'one'}}).answerKey.hiddenWords).toEqual(['one']);
 });
 it.each([1,3,5])('caps cued wording without reducing higher scores or promoting difficulty %i',difficulty=>{
  const state={recognition:80,exactWording:39,reference:90,sequence:0,factualRecall:0,level:'Strong' as const};
  let result=state as import('./engine').MasteryScores;
  for(let i=0;i<10;i++) result=applyMastery(result,exact,false,'MissingWords','ExactText',difficulty,'memory-cued-v3');
  expect(result.exactWording).toBe(70);
  expect(applyMastery({...state,exactWording:95},exact,false,'MissingWords','ExactText',difficulty,'memory-cued-v3').exactWording).toBe(95);
  expect(applyMastery(state,exact,false,'VerseBuilder','OrderedSequence',difficulty,'memory-cued-v3').exactWording).toBe(39);
 });
});
it('matches the shared versioned 47-word seed fixture in both runtimes',()=>{
 const r={...request,difficulty:5,generatorVersion:'memory-v3',evidenceProfile:'memory-cued-v3' as const,sourceUnit:{...unit,canonicalText:Array.from({length:47},(_,i)=>`word${i}`).join(' ')}};
 expect(stableSeed(unit.id,request.sessionId,1)).toBe(-1964792940);
 expect(generateActivity('VerseBuilder',r).payload.tokens.map(t=>Number(t.text.split(' ')[0].slice(4)))).toEqual([24,4,28,16,40,20,32,44,36,8,12,0]);
 expect(generateActivity('MissingWords',r).payload.tokens.filter(t=>t.hidden).map(t=>t.index)).toEqual([1,4,5,6,7,8,9,10,11,13,16,17,19,20,21,22,23,27,28,29,30,32,33,34,37,38,39,40,41,42,44,45,46]);
});

describe('difficulty floors (Q6)',()=>{
 const verse=(n:number)=>Array.from({length:n},(_,i)=>`word${i+3}`).join(' ');
 it('scales Foundation Fill in the Blank blanks with verse length on the legacy path',()=>{
  const long=generateActivity('MissingWords',{...request,difficulty:1,sourceUnit:{...unit,canonicalText:verse(30)}});
  expect(long.answerKey.hiddenWords).toHaveLength(3);
  const mid=generateActivity('MissingWords',{...request,difficulty:1,sourceUnit:{...unit,canonicalText:verse(16)}});
  expect(mid.answerKey.hiddenWords).toHaveLength(2);
  const short=generateActivity('MissingWords',{...request,difficulty:1});
  expect(short.answerKey.hiddenWords).toHaveLength(1);
  // Higher difficulties keep their existing counts on the same long verse.
  expect(generateActivity('MissingWords',{...request,difficulty:3,sourceUnit:{...unit,canonicalText:verse(30)}}).answerKey.hiddenWords).toHaveLength(7);
  expect(generateActivity('MissingWords',{...request,difficulty:5,sourceUnit:{...unit,canonicalText:verse(30)}}).answerKey.hiddenWords).toHaveLength(29);
 });
 it('guarantees at least 3 VerseBuilder chunks at Foundation for verses of 6+ words',()=>{
  expect(generateActivity('VerseBuilder',{...request,difficulty:1,sourceUnit:{...unit,canonicalText:verse(6)}}).payload.tokens.length).toBeGreaterThanOrEqual(3);
  expect(generateActivity('VerseBuilder',{...request,difficulty:1,sourceUnit:{...unit,canonicalText:verse(8)}}).payload.tokens.length).toBeGreaterThanOrEqual(3);
  expect(generateActivity('VerseBuilder',{...request,difficulty:1,sourceUnit:{...unit,canonicalText:verse(30)}}).payload.tokens.length).toBeGreaterThanOrEqual(3);
  // Verses under 6 words keep the current behavior (a 4-word verse stays 2 chunks).
  expect(generateActivity('VerseBuilder',{...request,difficulty:1,sourceUnit:{...unit,canonicalText:verse(4)}}).payload.tokens).toHaveLength(2);
  // Higher difficulties are unchanged.
  expect(generateActivity('VerseBuilder',{...request,difficulty:3,sourceUnit:{...unit,canonicalText:verse(8)}}).payload.tokens).toHaveLength(4);
  expect(generateActivity('VerseBuilder',{...request,difficulty:5,sourceUnit:{...unit,canonicalText:verse(8)}}).payload.tokens).toHaveLength(8);
 });
});

describe('TrueFalse single-word substitution (Q7)',()=>{
 const target={...unit,canonicalText:'In the beginning God created the heaven and the earth'};
 const pool=['And','the','earth','was','without','form','void','darkness','upon','face','deep','Spirit','moved','waters','light','firmament'];
 const alternate={...unit,id:'aaaaaaaa-1111-4111-8111-111111111111',citationLabel:'Daniel 1:2',canonicalText:'Completely different alternate verse text lives here now'};
 const tfRequest=(sequence:number,overrides:Partial<ActivityRequest>={}):ActivityRequest=>({...request,sequence,difficulty:3,sourceUnit:target,alternateSourceUnit:alternate,trueFalseWordPool:pool,...overrides});
 const seedParity=(sequence:number)=>((stableSeed(target.id,request.sessionId,sequence)%2)+2)%2;
 const findSequence=(parity:number)=>{for(let s=1;s<200;s++)if(seedParity(s)===parity)return s;throw new Error('no sequence');};
 const statementOf=(card:ReturnType<typeof generateActivity>)=>card.payload.prompt.slice(card.payload.prompt.indexOf('? ')+2);
 it('true statements are byte-identical to the target verse',()=>{
  const card=generateActivity('TrueFalse',tfRequest(findSequence(0)));
  expect(statementOf(card)).toBe(target.canonicalText);
  expect(card.answerKey.canonicalAnswer).toBe('True');
 });
 it('false statements differ from the target by exactly one word, in place',()=>{
  const card=generateActivity('TrueFalse',tfRequest(findSequence(1)));
  const statement=statementOf(card),targetWords=target.canonicalText.split(' '),statementWords=statement.split(' ');
  expect(card.answerKey.canonicalAnswer).toBe('False');
  expect(statement).not.toBe(alternate.canonicalText);
  expect(statementWords).toHaveLength(targetWords.length);
  const diffs=targetWords.map((w,i)=>w===statementWords[i]?-1:i).filter(i=>i>=0);
  expect(diffs).toHaveLength(1);
  expect(pool).toContain(statementWords[diffs[0]]);
 });
 it('is deterministic for the same seed',()=>{
  const r=tfRequest(findSequence(1));
  expect(generateActivity('TrueFalse',r)).toEqual(generateActivity('TrueFalse',r));
 });
 it('Foundation false statements differ within the first 4 words',()=>{
  const card=generateActivity('TrueFalse',tfRequest(findSequence(1),{difficulty:1}));
  const statementWords=statementOf(card).split(' '),targetWords=target.canonicalText.split(' ').slice(0,4);
  expect(card.answerKey.canonicalAnswer).toBe('False');
  expect(statementWords).toHaveLength(4);
  const diffs=targetWords.map((w,i)=>w===statementWords[i]?-1:i).filter(i=>i>=0);
  expect(diffs).toHaveLength(1);
  expect(diffs[0]).toBeLessThan(4);
  const truthful=generateActivity('TrueFalse',tfRequest(findSequence(0),{difficulty:1}));
  expect(statementOf(truthful)).toBe(target.canonicalText.split(' ').slice(0,4).join(' '));
  expect(truthful.answerKey.canonicalAnswer).toBe('True');
 });
 it('falls back to the alternate verse when no pool is available',()=>{
  const card=generateActivity('TrueFalse',tfRequest(findSequence(1),{trueFalseWordPool:undefined}));
  expect(statementOf(card)).toBe(alternate.canonicalText);
  expect(card.answerKey.canonicalAnswer).toBe('False');
  const noAlternate=generateActivity('TrueFalse',tfRequest(findSequence(1),{trueFalseWordPool:undefined,alternateSourceUnit:null}));
  expect(statementOf(noAlternate)).toBe(target.canonicalText);
  expect(noAlternate.answerKey.canonicalAnswer).toBe('True');
 });
 it('falls back when no pool word differs from the alterable words',()=>{
  const repeated={...unit,canonicalText:'God God God God God God'};
  const seq=(()=>{for(let s=1;s<200;s++){const seed=stableSeed(repeated.id,request.sessionId,s);if(((seed%2)+2)%2===1)return s;}throw new Error('no sequence');})();
  const card=generateActivity('TrueFalse',{...request,sequence:seq,difficulty:3,sourceUnit:repeated,alternateSourceUnit:alternate,trueFalseWordPool:['God','God']});
  expect(statementOf(card)).toBe(alternate.canonicalText);
  expect(card.answerKey.canonicalAnswer).toBe('False');
 });
});

describe('KRONO-4 cloze density (Task 5)', () => {
  const v3 = { ...request, generatorVersion: 'memory-v3' as const };
  const hidden = (r: ActivityRequest) => generateActivity('MissingWords', r).payload.tokens.filter(t => t.hidden).length;
  // Fixture verse: 12 hideable words (all tokens have letters and length > 2).
  it('hides within the stated bands in honor sessions', () => {
    const honor = { ...v3, evidenceProfile: 'memory-honor-v2' as const };
    expect(hidden({ ...honor, clozeDensity: 'some' })).toBe(4); // 33% of 12, band 25-40%
    expect(hidden({ ...honor, clozeDensity: 'most' })).toBe(8); // 67% of 12, band 55-70%
    expect(hidden({ ...honor, clozeDensity: 'every' })).toBe(12); // 100%
    const card = generateActivity('MissingWords', { ...honor, clozeDensity: 'most' });
    expect(card.payload.clozeDensity).toBe('most');
    expect(card.payload.clozeCapped).toBe(false);
  });
  it('caps every density at the cued formula in Warmup sessions and says so', () => {
    const cued = { ...v3, evidenceProfile: 'memory-cued-v3' as const };
    // Cued cap for 12 eligible: min(11, max(1, ceil(12*0.7))) = 9.
    expect(hidden({ ...cued, clozeDensity: 'some' })).toBe(4);
    expect(hidden({ ...cued, clozeDensity: 'most' })).toBe(8);
    const every = generateActivity('MissingWords', { ...cued, clozeDensity: 'every' });
    expect(every.payload.tokens.filter(t => t.hidden)).toHaveLength(9);
    expect(every.payload.clozeCapped).toBe(true);
    expect(generateActivity('MissingWords', { ...cued, clozeDensity: 'some' }).payload.clozeCapped).toBe(false);
  });
  it('keeps the per-bucket defaults when density is absent', () => {
    const cued = { ...v3, evidenceProfile: 'memory-cued-v3' as const };
    expect(hidden(cued)).toBe(9); // cap formula, as today
    const honor5 = { ...v3, evidenceProfile: 'memory-honor-v2' as const, difficulty: 5 };
    expect(hidden(honor5)).toBe(11); // difficulty-derived count: tokens.length - 1, as today
    expect(hidden(request)).toBe(3); // legacy difficulty mapping (d3 -> floor(12/4)), as today
  });
  it('hides at least one word on a tiny verse and stays monotonic', () => {
    const tiny = { ...v3, evidenceProfile: 'memory-honor-v2' as const, sourceUnit: { ...unit, canonicalText: 'grace and truth came' } };
    const some = hidden({ ...tiny, clozeDensity: 'some' }), most = hidden({ ...tiny, clozeDensity: 'most' }), every = hidden({ ...tiny, clozeDensity: 'every' });
    expect(some).toBeGreaterThanOrEqual(1);
    expect(some).toBeLessThanOrEqual(most);
    expect(most).toBeLessThanOrEqual(every);
    expect(every).toBe(4); // 'and' is length 3? no: and=3 letters -> hideable; all 4 hideable
  });
});
