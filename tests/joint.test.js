import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,operator,reject,conservation} from './helpers.js';

function seat(model,group,kind,fields,key) {
  const revision=model.group(group).revision;
  return model.submit(group,'seat',key??('seat-'+group+'-'+kind+'-'+revision+'-'+Math.random().toString(36).slice(2)),{revision,seat:kind,...fields});
}

test('two seats can each file and revise a proposal without blocking each other',t=>{
  const model=fixture(t);
  const base=model.group('morning');
  const first=seat(model,'morning','folds',{menu:'folds',count:4,label:'甲'},'seat-one-1');
  assert.equal(first.revision,1);
  const second=seat(model,'morning','cold',{menu:'cold',count:4,label:'甲'},'seat-two-1');
  assert.equal(second.revision,2);
  const work=model.group('morning');
  assert.equal(work.state,'draft');
  assert.deepEqual(work.allocation,[]);
  assert.equal(work.seats.folds.menu,'folds');
  assert.equal(work.seats.cold.menu,'cold');
  const revised=seat(model,'morning','folds',{menu:'folds',count:5,label:'乙'},'seat-three-1');
  assert.equal(revised.revision,3);
  assert.equal(model.group('morning').seats.folds.count,5);
  assert.equal(model.group('morning').seats.cold.count,4);
  assert.equal(base.revision,0);
  conservation(model);
});

test('a reserved single-menu lock survives both seat proposals untouched until the joint confirm',t=>{
  const model=fixture(t);
  const action=operator(model);
  action.action('reserve');
  const locked=model.group('morning');
  const supply=model.supply();
  seat(model,'morning','folds',{menu:'folds',count:4,label:'甲'},'seat-alpha');
  seat(model,'morning','cold',{menu:'cold',count:4,label:'甲'},'seat-bravo');
  assert.deepEqual(model.group('morning').allocation,locked.allocation);
  assert.deepEqual(model.supply(),supply);
  assert.equal(model.group('morning').state,'reserved');
  conservation(model);
});

test('joint confirm needs both seats and refuses same menu or mismatched counts side by side',t=>{
  const model=fixture(t);
  reject('seat_missing',()=>model.submit('morning','joint','joint-empty-1',{revision:0,count:4,menus:'folds,cold'}));
  seat(model,'morning','folds',{menu:'folds',count:4,label:'甲'},'seat-alpha');
  seat(model,'morning','cold',{menu:'folds',count:4,label:'甲'},'seat-bravo');
  const same=model.joint('morning',{});
  assert.equal(same.ready,false);
  assert.equal(same.problem.code,'seat_disagreement');
  assert.equal(same.problem.facts.reason,'same_menu');
  assert.equal(same.seats.folds.menu,'folds');
  assert.equal(same.seats.cold.menu,'folds');
  reject('seat_disagreement',()=>model.submit('morning','joint','joint-same-1',{revision:2}));
  const before=model.group('morning');
  seat(model,'morning','cold',{menu:'cold',count:6,label:'甲'},'seat-charlie');
  const mismatch=model.joint('morning',{});
  assert.equal(mismatch.problem.facts.reason,'count_mismatch');
  reject('seat_disagreement',()=>model.submit('morning','joint','joint-count-1',{revision:3}));
  assert.deepEqual(model.group('morning'),model.group('morning'));
  assert.equal(before.seats.cold.count,4);
  conservation(model);
});

test('merged greens are counted once at 90 g per person and fit only when affordable',t=>{
  const model=fixture(t);
  const action=operator(model);
  action.action('reserve');
  const locked=model.group('morning');
  const supply=model.supply();
  seat(model,'morning','folds',{menu:'folds',count:4,label:'甲'},'seat-alpha');
  seat(model,'morning','cold',{menu:'cold',count:6,label:'甲'},'seat-bravo');
  const inspect=model.joint('morning',{count:4});
  assert.equal(inspect.unified.menus.length,2);
  const greens=inspect.rows.find(row=>row.food==='greens');
  assert.equal(greens.each,90);
  assert.equal(greens.grams,360);
  assert.equal(inspect.allocation.filter(row=>row.lot.startsWith('G-'))
    .reduce((sum,row)=>sum+row.grams,0),360);
  assert.equal(inspect.ready,true);
  const confirmed=model.submit('morning','joint','joint-fit-1',{revision:3,count:4,menus:'folds,cold'});
  assert.equal(confirmed.state,'reserved');
  const held=model.supply().find(row=>row.id==='greens');
  assert.equal(held.held,360);
  assert.notEqual(held.held,160+360);
  assert.deepEqual(locked.allocation.find(row=>row.food==='greens'&&row.lot==='G-A').grams,120);
  conservation(model);
});

test('confirmed joint plan reuses the group own unissued lock and merges both menus once',t=>{
  const model=fixture(t);
  const action=operator(model);
  action.action('reserve');
  const locked=model.group('morning');
  seat(model,'morning','folds',{menu:'folds',count:4,label:'甲'},'seat-alpha');
  seat(model,'morning','cold',{menu:'cold',count:4,label:'甲'},'seat-bravo');
  const result=model.submit('morning','joint','joint-do-1',{revision:3,menus:'folds,cold',count:4});
  assert.equal(result.state,'reserved');
  const work=model.group('morning');
  assert.deepEqual(work.plan.menus,['folds','cold']);
  assert.equal(work.plan.steps.length,6);
  assert.deepEqual(work.plan.rows.map(row=>row.food).sort(),
    ['flour','ginger','greens','oil','tofu','vinegar','water']);
  const greens=work.allocation.filter(row=>row.food==='greens');
  assert.equal(greens.reduce((sum,row)=>sum+row.grams,0),360);
  const byLot=new Map();
  for (const row of work.allocation) byLot.set(row.lot,(byLot.get(row.lot)??0)+row.grams);
  assert.equal(byLot.get('G-A'),300);
  assert.equal(byLot.get('G-B'),60);
  const oldGreens=locked.allocation.find(row=>row.food==='greens'&&row.lot==='G-A');
  assert.equal(oldGreens.grams,120);
  assert.equal(model.supply().find(row=>row.id==='greens').held,360);
  conservation(model);
});

test('joint confirm refuses 409 with exact merged greens shortfall and keeps the old lock',t=>{
  const model=fixture(t);
  const morning=operator(model);
  morning.plan(4);
  morning.action('reserve');
  const family=operator(model,'family');
  family.plan(10,'cold','family');
  family.action('reserve');
  seat(model,'morning','folds',{menu:'folds',count:4,label:'甲'},'seat-alpha');
  seat(model,'morning','cold',{menu:'cold',count:6,label:'甲'},'seat-bravo');
  const before=model.group('morning');
  const supply=model.supply();
  assert.equal(model.supply().find(row=>row.id==='greens').held,660);
  const gap=model.joint('morning',{count:8,menus:'folds,cold'});
  assert.equal(gap.ready,false);
  assert.equal(gap.shortages.find(row=>row.food==='greens').missing,20);
  reject('shortage',()=>model.submit('morning','joint','joint-too-much-1',{revision:4,count:8,menus:'folds,cold'}));
  assert.deepEqual(model.group('morning'),before);
  assert.deepEqual(model.supply(),supply);
  conservation(model);
});

test('no seat or joint action is allowed once any batch has been issued',t=>{
  const model=fixture(t);
  const action=operator(model);
  action.action('reserve');
  action.action('issue',{lot:'F-A'});
  const before=model.group('morning');
  reject('inactive',()=>seat(model,'morning','folds',{menu:'folds',count:4,label:'甲'},'seat-late-1'));
  const late=model.joint('morning',{menus:'folds,cold',count:4});
  assert.equal(late.problem.code,'inactive');
  reject('inactive',()=>model.submit('morning','joint','joint-late-1',{revision:2,menus:'folds,cold',count:4}));
  assert.deepEqual(model.group('morning'),before);
  conservation(model);
});

test('confirmed joint group runs six steps with internal order and one greens gate',t=>{
  const model=fixture(t);
  const action=operator(model);
  action.action('reserve');
  seat(model,'morning','folds',{menu:'folds',count:4,label:'甲'},'seat-alpha');
  seat(model,'morning','cold',{menu:'cold',count:4,label:'甲'},'seat-bravo');
  model.submit('morning','joint','joint-six-1',{revision:3,menus:'folds,cold',count:4});
  const state=model.stages('morning');
  assert.equal(state.steps.length,6);
  assert.equal(state.summary.required,1228);
  assert.equal(state.summary.minutes,24);
  assert.deepEqual(state.summary.available,[]);
  const row=id=>state.steps.find(step=>step.id===id);
  assert.deepEqual(row('mix').missing.sort(),['flour','water']);
  assert.deepEqual(row('fold').waitingFor,['mix']);
  assert.deepEqual(row('identify').missing.sort(),['greens','tofu']);
  assert.deepEqual(row('balance').waitingFor,['identify']);
  for (const part of model.group('morning').allocation) {
    if (part.food!=='greens') action.action('issue',{lot:part.lot});
  }
  const after=model.stages('morning');
  const read=id=>after.steps.find(step=>step.id===id);
  assert.equal(read('mix').allowed,true);
  assert.deepEqual(read('fold').missing,['greens']);
  assert.deepEqual(read('identify').missing,['greens']);
  assert.equal(read('balance').allowed,false);
  action.action('step',{step:'mix'});
  reject('not_ready',()=>action.action('step',{step:'fold'}));
  reject('not_ready',()=>action.action('step',{step:'identify'}));
  const greens=model.group('morning').allocation.filter(part=>part.food==='greens');
  assert.equal(greens.reduce((sum,part)=>sum+part.grams,0),360);
  for (const part of greens) action.action('issue',{lot:part.lot});
  const ready=model.stages('morning');
  assert.deepEqual(ready.summary.available.sort(),['fold','identify']);
  action.action('step',{step:'fold'});
  action.action('step',{step:'identify'});
  assert.deepEqual(model.stages('morning').summary.available.sort(),['balance','tell']);
  action.action('step',{step:'tell'});
  reject('steps_incomplete',()=>action.action('finish'));
  action.action('step',{step:'balance'});
  action.action('step',{step:'caption'});
  action.action('finish');
  const record=model.record('morning');
  assert.equal(record.joint,true);
  assert.equal(record.menus.length,2);
  assert.equal(record.completed.length,6);
  assert.equal(record.steps,6);
  const slip=model.printable('morning');
  assert.ok(slip.includes('面团折叠示范'));
  assert.ok(slip.includes('豆腐拌料示范'));
  for (const step of record.completed) assert.ok(slip.includes(step.title));
  assert.ok(slip.includes('G-A · 300 g'));
  assert.ok(slip.includes('G-B · 60 g'));
  conservation(model);
});

test('joint confirm survives a database reopen with both seat proposals and merged state',async t=>{
  const {counter}=await import('../counter/book.js');
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const directory=await mkdtemp(join(tmpdir(),'joint-sqlite-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const database=join(directory,'work.sqlite');
  const first=counter(database);
  first.submit('morning','reserve','re-1-12345678',{revision:0});
  first.submit('morning','seat','re-2-12345678',{revision:1,seat:'folds',menu:'folds',count:4,label:'甲'});
  first.submit('morning','seat','re-3-12345678',{revision:2,seat:'cold',menu:'cold',count:4,label:'甲'});
  const saved=first.submit('morning','joint','re-4-12345678',{revision:3,menus:'folds,cold',count:4});
  const savedWork=first.group('morning');
  const savedSupply=first.supply();
  first.close();
  const second=counter(database);
  t.after(()=>second.close());
  assert.deepEqual(second.group('morning'),savedWork);
  assert.deepEqual(second.supply(),savedSupply);
  assert.deepEqual(second.submit('morning','joint','re-4-12345678',{revision:3,menus:'folds,cold',count:4}),
    {...saved,reused:true});
  assert.equal(second.stages('morning').steps.length,6);
  conservation(second);
});

test('HTTP exposes seat and joint endpoints with 409 conflicts and unchanged state',async t=>{
  const {once}=await import('node:events');
  const {serve}=await import('../counter/http.js');
  const model=fixture(t);
  model.submit('morning','reserve','http-reserve-1',{revision:0});
  model.submit('family','plan','http-family-plan-1',{revision:0,count:8,menu:'cold',label:'乙'});
  model.submit('family','reserve','http-family-lock-1',{revision:1});
  const server=serve(model,'dist/split');
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
  const origin='http://127.0.0.1:'+server.address().port;
  const post=async(action,key,body)=>{
    const response=await fetch(origin+'/api/group/morning/'+action,{method:'POST',
      headers:{'content-type':'application/json','x-operation':key},body:JSON.stringify(body)});
    return {status:response.status,data:await response.json()};
  };
  const get=async path=>{
    const response=await fetch(origin+path);
    return {status:response.status,data:await response.json()};
  };
  const first=await post('seat','http-seat-one-1',{revision:1,seat:'folds',menu:'folds',count:4,label:'甲'});
  assert.equal(first.status,201);
  assert.equal(first.data.seat.menu,'folds');
  const second=await post('seat','http-seat-two-1',{revision:2,seat:'cold',menu:'cold',count:6,label:'甲'});
  assert.equal(second.status,201);
  const inspect=await get('/api/group/morning/joint');
  assert.equal(inspect.status,200);
  assert.equal(inspect.data.problem.code,'seat_disagreement');
  assert.equal(inspect.data.problem.facts.reason,'count_mismatch');
  const before=model.group('morning');
  const supply=model.supply();
  const refused=await post('joint','http-joint-short-1',{revision:3,menus:'folds,cold',count:9,label:'甲'});
  assert.equal(refused.status,409);
  assert.equal(refused.data.code,'shortage');
  assert.equal(refused.data.facts.shortages.find(row=>row.food==='greens').missing,10);
  assert.deepEqual(model.group('morning'),before);
  assert.deepEqual(model.supply(),supply);
  const ready=await get('/api/group/morning/joint?count=4&a=folds&b=cold&label=%E7%94%B2');
  assert.equal(ready.data.ready,true);
  assert.equal(ready.data.rows.find(row=>row.food==='greens').each,90);
  const confirmed=await post('joint','http-joint-done-1',{revision:3,menus:'folds,cold',count:4,label:'甲'});
  assert.equal(confirmed.status,201);
  const stages=await get('/api/group/morning/stages');
  assert.equal(stages.data.steps.length,6);
  const html=await fetch(origin+'/');
  assert.ok(html.headers.get('content-security-policy'));
  const api=await fetch(origin+'/api/groups');
  assert.equal(api.headers.get('content-security-policy'),null);
  assert.equal(api.headers.get('x-content-type-options'),'nosniff');
  conservation(model);
});
