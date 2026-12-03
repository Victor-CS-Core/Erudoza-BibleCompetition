// @vitest-environment node
import {afterEach,expect,it} from 'vitest';
import {createNativeTestApp,TEST_ORG} from '../test-runtime';
import {Store} from '../store';
import type {D1Database} from '@cloudflare/workers-types';
import type {PracticeRoom as RoomDto} from '../../../src/api/practice';

let app:Awaited<ReturnType<typeof createNativeTestApp>>;
afterEach(async()=>{await app?.runtime.dispose();});

// Regression: bootstrap derives the viewer's invitations from the rooms the
// SQL scope returns. An invited student is not a member yet, so before the
// fix the room was scoped out and the invitation never surfaced.
it('surfaces a pending room invitation in the invited student bootstrap only',async()=>{
  app=await createNativeTestApp();
  const store=new Store(app.db as unknown as D1Database),season=crypto.randomUUID();
  await store.insert('season',season,TEST_ORG,{id:season,status:'Active',name:'Practice'});
  await store.insert('practice-setting',TEST_ORG,TEST_ORG,{enabled:true});
  const coach=(await app.login()).headers.get('set-cookie')!.split(';')[0];
  const call=(path:string,who:string,method='GET',data?:unknown)=>app.fetch(`/api/v1/organizations/${TEST_ORG}/practice${path}`,{method,headers:{Cookie:who,Origin:'https://erudoza.test','Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
  const makeStudent=async(name:string)=>{
    const response=await app.fetch(`/api/v1/organizations/${TEST_ORG}/students`,{method:'POST',headers:{Cookie:coach,Origin:'https://erudoza.test'},body:JSON.stringify({userName:name,displayName:name,password:'Testing!123'})});
    expect(response.status).toBe(201);
    const student=await response.json() as {userId:string};
    const login=await app.fetch('/api/v1/auth/login',{method:'POST',headers:{Origin:'https://erudoza.test'},body:JSON.stringify({identifier:name,password:'Testing!123'})});
    return {...student,cookie:login.headers.get('set-cookie')!.split(';')[0]};
  };
  const invited=await makeStudent('invited-one'),bystander=await makeStudent('not-invited');
  let room=await (await call('/rooms',coach,'POST',{seasonId:season,teamSize:2,questionCount:10,coached:true})).json() as RoomDto;
  const invite=await call(`/rooms/${room.id}/commands`,coach,'POST',{commandId:crypto.randomUUID(),revision:room.revision,action:'invite',targetUserId:invited.userId,team:1});
  expect(invite.status,await invite.clone().text()).toBe(200);
  room=await invite.json() as RoomDto;

  const bootstrapOf=async(who:string)=>await (await call('/bootstrap',who)).json() as {invitations:{id:string;roomId:string}[];rooms:{id:string}[]};
  const invitedView=await bootstrapOf(invited.cookie);
  expect(invitedView.invitations).toHaveLength(1);
  expect(invitedView.invitations[0].roomId).toBe(room.id);
  // The room summary itself stays hidden until the student joins.
  expect(invitedView.rooms.map(r=>r.id)).not.toContain(room.id);
  // No leakage to a student with no invitation.
  const bystanderView=await bootstrapOf(bystander.cookie);
  expect(bystanderView.invitations).toHaveLength(0);
  expect(bystanderView.rooms.map(r=>r.id)).not.toContain(room.id);

  // Accepting consumes the invitation; the room then appears as a member room.
  const accepted=await call(`/invitations/${invitedView.invitations[0].id}/accept`,invited.cookie,'POST',{team:1});
  expect(accepted.status,await accepted.clone().text()).toBe(200);
  const joinedView=await bootstrapOf(invited.cookie);
  expect(joinedView.invitations).toHaveLength(0);
  expect(joinedView.rooms.map(r=>r.id)).toContain(room.id);
});
