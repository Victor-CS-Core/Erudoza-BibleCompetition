// @vitest-environment node
import {afterEach,expect,it} from 'vitest';
import {createNativeTestApp,TEST_ORG} from '../test-runtime';
import {Store} from '../store';
import type {D1Database} from '@cloudflare/workers-types';
import type {PracticeRoom as RoomDto} from '../../../src/api/practice';

let app:Awaited<ReturnType<typeof createNativeTestApp>>;
afterEach(async()=>{await app?.runtime.dispose();});

const waitFor=async(fn:()=>boolean,ms=5000):Promise<boolean>=>{const start=Date.now();while(Date.now()-start<ms){if(fn())return true;await new Promise(r=>setTimeout(r,25));}return fn();};

it('closes a removed member\u2019s socket while an active member keeps the stream',async()=>{
  app=await createNativeTestApp();
  const store=new Store(app.db as unknown as D1Database),season=crypto.randomUUID();
  await store.insert('season',season,TEST_ORG,{id:season,status:'Active',name:'Practice'});
  await store.insert('practice-setting',TEST_ORG,TEST_ORG,{enabled:true});
  const coach=(await app.login()).headers.get('set-cookie')!.split(';')[0];
  const call=(path:string,who:string,method='GET',data?:unknown)=>app.fetch(`/api/v1/organizations/${TEST_ORG}/practice${path}`,{method,headers:{Cookie:who,Origin:'https://erudoza.test','Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
  const students=[];
  for(const name of ['socket-a','socket-b']){
    const response=await app.fetch(`/api/v1/organizations/${TEST_ORG}/students`,{method:'POST',headers:{Cookie:coach,Origin:'https://erudoza.test'},body:JSON.stringify({userName:name,displayName:name,password:'Testing!123'})});
    expect(response.status).toBe(201);
    const student=await response.json() as {userId:string};
    const login=await app.fetch('/api/v1/auth/login',{method:'POST',headers:{Origin:'https://erudoza.test'},body:JSON.stringify({identifier:name,password:'Testing!123'})});
    students.push({...student,cookie:login.headers.get('set-cookie')!.split(';')[0]});
  }
  let room=await (await call('/rooms',coach,'POST',{seasonId:season,teamSize:2,questionCount:10,coached:true})).json() as RoomDto;
  const command=async(who:string,action:string,extra:Record<string,unknown>={})=>{const response=await call(`/rooms/${room.id}/commands`,who,'POST',{commandId:crypto.randomUUID(),revision:room.revision,action,...extra});expect(response.status,await response.clone().text()).toBe(200);room=await response.json() as RoomDto;return room;};
  for(const student of students){
    await command(coach,'invite',{targetUserId:student.userId,team:1});
    let bootstrap:{invitations:{id:string}[]}|undefined;
    for(let retry=0;retry<40;retry++){bootstrap=await (await call('/bootstrap',student.cookie)).json() as typeof bootstrap;if(bootstrap?.invitations.length)break;await new Promise(r=>setTimeout(r,25));}
    expect(bootstrap?.invitations.length).toBe(1);
    const accepted=await call(`/invitations/${bootstrap!.invitations[0].id}/accept`,student.cookie,'POST',{team:1});
    expect(accepted.status,await accepted.clone().text()).toBe(200);
    room=await accepted.json() as RoomDto;
  }
  const openSocket=async(who:string)=>{
    const response=await app.fetch(`/api/v1/organizations/${TEST_ORG}/practice/rooms/${room.id}/socket`,{headers:{Cookie:who,Origin:'https://erudoza.test',Upgrade:'websocket'}});
    expect(response.status).toBe(101);
    const socket=response.webSocket!;socket.accept();return socket;
  };
  const socketA=await openSocket(students[0].cookie);
  const watch=(socket:typeof socketA)=>{
    const state={messages:[] as {type?:string}[],closed:-1};
    socket.addEventListener('message',(event:{data:unknown})=>{try{state.messages.push(JSON.parse(String(event.data)));}catch{/* ignore non-JSON frames */}});
    socket.addEventListener('close',(event:{code:number})=>{state.closed=event.code;});
    return state;
  };
  const stateA=watch(socketA);
  const socketB=await openSocket(students[1].cookie),stateB=watch(socketB);
  // Baseline: a current member gets diagnostics replies.
  socketA.send(JSON.stringify({type:'Ping',id:'before'}));
  expect(await waitFor(()=>stateA.messages.some(m=>m.type==='Pong'))).toBe(true);
  // The owner removes student A; the committed removal closes A's sockets.
  await command(coach,'remove',{targetUserId:students[0].userId});
  expect(await waitFor(()=>stateA.closed!==-1)).toBe(true);
  expect(stateA.closed).toBe(1008);
  // No further diagnostics are served to the removed member.
  const pongsBefore=stateA.messages.filter(m=>m.type==='Pong').length;
  try{socketA.send(JSON.stringify({type:'Ping',id:'after'}));}catch{/* already closed */}
  await new Promise(r=>setTimeout(r,500));
  expect(stateA.messages.filter(m=>m.type==='Pong').length).toBe(pongsBefore);
  // The remaining member is unaffected.
  expect(stateB.closed).toBe(-1);
  socketB.send(JSON.stringify({type:'Ping',id:'still-here'}));
  expect(await waitFor(()=>stateB.messages.some(m=>m.type==='Pong'))).toBe(true);
  socketB.close(1000);
},30000);
