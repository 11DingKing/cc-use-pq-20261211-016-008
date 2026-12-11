import {act,query} from './api.js';
import {actions,button,el,form,grams,h,option,p,panel} from './ui.js';

const who={folds:'面点席',cold:'冷盘席'};
const pick=(name,menus,value,attrs={})=>{
  const node=el('select',{name,...attrs},...menus.map(item=>option(item.id,item.title)));
  if(value) node.value=value;
  return node;
};

export async function jointPanel(host,id,menus,events) {
  let data,busy=false,params=null;
  const note=p('',{class:'note','aria-live':'polite','data-joint-message':true});
  async function load(next=params) {
    params=next;
    try {
      data=await query('group/'+id+'/joint'+(next?'?'+next:''),{signal:events.signal});
      if(!events.signal.aborted) draw();
    } catch(error) {
      if(!events.signal.aborted) note.textContent=error.message;
    }
  }
  async function send(operation,body) {
    if(busy) return;
    busy=true;
    note.textContent='正在办理…';
    try {
      const result=await act(id,operation,crypto.randomUUID(),body);
      if(operation==='seat') {
        data.seats[result.seat.seat]=result.seat;
        draw();
        note.textContent='本席提案已登记，不影响另一席。';
      } else {
        data.joint={count:data.unified.count};
        draw();
        note.textContent='拼堂合案已确认。';
        events.after?.();
      }
    } catch(error) {
      const gaps=(error.facts?.shortages??[]).map(row=>row.name+' 缺 '+grams(row.missing)).join('、');
      note.textContent=error.message+(gaps?'：'+gaps:'');
    } finally {busy=false;}
  }
  function seatForm(seat,held) {
    return form(values=>send('seat',{seat,...Object.fromEntries([...values].map(([key,value])=>
      [key,key==='count'?Number(value):value])),seatRevision:held?.revision??0}),
    h(4,who[seat]),
    el('label',{},'菜单',pick('menu',menus,held?.menu??(seat==='folds'?'folds':'cold'),
      {'data-seat-menu':seat})),
    el('label',{},'人数',el('input',{type:'number',name:'count',min:1,max:10,required:true,
      value:held?.count??data.defaults.count,'data-seat-count':seat})),
    el('label',{},'名称',el('input',{name:'label',maxlength:42,required:true,
      value:held?.label??data.defaults.label,'data-seat-label':seat})),
    actions(el('button',{type:'submit','data-seat':seat},held?'更新本席提案':'登记本席提案')));
  }
  function draw() {
    const held=data.seats,fold=held.folds,cold=held.cold,both=fold&&cold;
    const same=both&&fold.menu===cold.menu,differ=both&&fold.count!==cold.count;
    const parts=[panel(h(3,'分席提报'),el('div',{class:'seats'},seatForm('folds',fold),seatForm('cold',cold)))];
    if(same||differ) parts.push(panel(h(3,'席位分歧'),
      p(same?'两席选择了同一套菜单，请指定两套不同菜单。':'两席拟定人数不一致，请指定统一人数。',
        {class:'error','data-disagreement':same?'same_menu':'count_mismatch'}),
      p('面点席 '+(fold?fold.count+' 人':'未提报')+' · 冷盘席 '+(cold?cold.count+' 人':'未提报'))));
    if(!both) parts.push(p('两席均提报后才能合案。',{'data-seat-missing':true}));
    if(both) {
      const first=fold.menu;
      const second=cold.menu===first?(first==='folds'?'cold':'folds'):cold.menu;
      const check=form(values=>load(new URLSearchParams(Object.fromEntries(
        [['count',values.get('count')],['a',values.get('a')],['b',values.get('b')],
          ['label',values.get('label')]]))),
      h(3,'拼堂合案预估'),
      el('label',{},'统一采纳人数',el('input',{type:'number',name:'count',min:1,max:10,
        value:fold.count===cold.count?fold.count:'',required:true,'data-unified-count':true})),
      el('label',{},'面点席菜单',pick('a',menus,first,{'data-joint-menu':'a'})),
      el('label',{},'冷盘席菜单',pick('b',menus,second,{'data-joint-menu':'b'})),
      el('label',{},'合案名称',el('input',{name:'label',maxlength:42,value:fold.label,required:true,
        'data-joint-label':true})),
      actions(el('button',{type:'submit','data-joint-check':true},'预估归并食材')));
      parts.push(panel(check));
      if(data.problem&&data.problem.code!=='seat_missing')
        parts.push(p(data.problem.message,{class:'error','data-joint-problem':data.problem.code}));
      if(data.rows.length) {
        parts.push(panel(h(3,'归并食材'),el('ul',{class:'rows'},...data.rows.map(row=>el('li',{},
          h(4,row.name),p('每人 '+grams(row.each)+' · 本组 '+grams(row.grams),{'data-merged':row.food}),
          p('可用 '+grams(row.available)+(row.missing?' · 缺 '+grams(row.missing):' · 够用'),
            {class:row.missing?'error':'note'}))))));
        parts.push(panel(h(3,'归并批次'),el('ol',{class:'rows'},...data.allocation.map(row=>el('li',{},
          p(row.lot+' · '+grams(row.grams))))),
          data.ready?p('归并后可以备齐。',{'data-joint-ready':'true'}):
            p('归并后仍缺料，确认会被拒绝。',{'data-joint-ready':'false'}),
          actions(button('确认拼堂合案',()=>send('joint',{revision:data.revision,
            menus:data.unified.menus.join(','),count:data.unified.count,label:data.unified.label}),
            {'data-joint-confirm':true,disabled:Boolean(data.problem)}))));
      }
    }
    if(data.joint) parts.push(panel(h(3,'合案已锁定',{'data-joint-confirmed':true}),
      p('双菜拼堂 · '+data.joint.count+' 人'),
      p('6 道环节领齐归并食材后方可签发记录。',{class:'note'})));
    parts.push(note);
    host.replaceChildren(h(2,'分席提报与拼堂合案',{'data-joint':id}),...parts);
  }
  await load();
}
