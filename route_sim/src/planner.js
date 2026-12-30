'use strict';
const el = id => document.getElementById(id);
const field = el('field');
field.replaceChildren(el('field-layout'));
const layer = document.createElementNS(field.namespaceURI,'g');
field.append(layer);
const storageKey = 'override.plan.v1';
const fresh = () => [Plan.step('setPose',-61.5,0,90)];
let steps=fresh(), selected=0, drag=null;
const past=[], future=[];
let playing=false, animation, previewPath;
const slider=el('progress');
function pause(){
  playing=false;
  cancelAnimationFrame(animation);
  el('preview').textContent='Preview';
}
function scrub(){
  const position=Number(slider.value);
  const p=Plan.preview(previewPath,position);
  const robot=el('footprint');
  robot.setAttribute('transform','translate('+p.x+' '+(-p.y)+') rotate('+p.h+')');
  robot.querySelectorAll('line,circle').forEach(part=>part.style.display=position===selected?'':'none');
  el('progress-label').textContent=position?'Step '+Math.ceil(position):'Start';
}
slider.oninput=()=>{pause();scrub();};
el('preview').onclick=()=>{
  if(playing){pause();return;}
  playing=true;
  el('preview').textContent='Pause';
  const start=performance.now(), offset=slider.value===slider.max?0:Number(slider.value);
  function frame(now){
    slider.value=Math.min(Number(slider.max),offset+(now-start)/1200);
    scrub();
    if(Number(slider.value)>=Number(slider.max))pause();
    else animation=requestAnimationFrame(frame);
  }
  animation=requestAnimationFrame(frame);
};
function message(text) { el('notice').textContent=text; }
function remember() {
  try {localStorage.setItem(storageKey,JSON.stringify(steps));}
  catch {message('Use Save plan to keep a copy. Browser storage is unavailable.');}
}
function snapshot() {return structuredClone({steps,selected});}
function commit(before) {
  if(JSON.stringify(before.steps)!==JSON.stringify(steps)) {
    past.push(before);
    if(past.length>100) past.shift();
    future.length=0;
    remember();
  }
  render();
}
function change(fn) {
  const before=snapshot();
  fn();
  try {Plan.validate(steps);}
  catch(e){({steps,selected}=before);render();message(e.message);return;}
  commit(before);
}
function restore(from,to){
  if(!from.length||drag)return;
  to.push(snapshot());
  ({steps,selected}=from.pop());
  remember();render();
}
function draw() {
  pause();
  const trace=Plan.trace(steps);
  previewPath=trace;
  slider.max=steps.length-1;
  slider.disabled=el('preview').disabled=steps.length===1;
  slider.value=selected;
  el('progress-label').textContent=selected?'Step '+selected:'Start';
  let lines='',markers='';
  trace.forEach(({points,pose,pivot},i)=>{
    const s=steps[i], active=i===selected;
    const color=s.reverse?'var(--ghost)':'var(--accent)';
    if(Plan.drive(s.kind)||pivot){
      lines+='<polyline fill="none" stroke="'+color+'" stroke-width="'+(active?1.15:.75)+'" stroke-dasharray="'+(s.reverse?'2 1.2':'none')+'" points="'+points.map(p=>p.x+','+(-p.y)).join(' ')+'"/>';
      const a=points[Math.floor((points.length-1)/2)], b=points[Math.floor((points.length-1)/2)+1];
      lines+='<path fill="'+color+'" transform="translate('+((a.x+b.x)/2)+' '+(-(a.y+b.y)/2)+') rotate('+Plan.bearing(a,b)+')" d="M0 -2.4L1.6 1.6L0 1L-1.6 1.6Z"/>';
    }
    if(pivot && active){
      lines+='<line x1="'+pivot.x+'" y1="'+(-pivot.y)+'" x2="'+pose.x+'" y2="'+(-pose.y)+'" stroke="#ffcf68" stroke-width=".5"/>';
      lines+='<circle cx="'+pivot.x+'" cy="'+(-pivot.y)+'" r="1.25" fill="#ffcf68" stroke="#111" stroke-width=".35"/>';
    }
    if(s.kind==='turnToPoint'||s.kind==='swingToPoint') lines+='<line x1="'+pose.x+'" y1="'+(-pose.y)+'" x2="'+s.x+'" y2="'+(-s.y)+'" stroke="#ffcf68" stroke-width=".55" stroke-dasharray="1 1"/>';
    if(Plan.xy(s.kind)) markers+='<g data-index="'+i+'" transform="translate('+s.x+' '+(-s.y)+')"><circle r="3.2" fill="'+(active?'#fff':i?color:'#ffcf68')+'" stroke="#101315" stroke-width=".6"/><text text-anchor="middle" y="1.18" font-size="3.35" font-weight="700" fill="#111">'+(i||'S')+'</text></g>';
  });
  const p=trace[selected].pose;
  const handle=Plan.facing(steps[selected].kind)?'<line y1="-7" y2="-12" stroke="#ffcf68" stroke-width=".6"/><circle data-index="'+selected+'" data-rotate="1" cy="-12" r="2.3" fill="#ffcf68" stroke="#101315" stroke-width=".5"/>':'';
  layer.innerHTML=lines+'<g id="footprint" transform="translate('+p.x+' '+(-p.y)+') rotate('+p.h+')"><rect '+Field.footprint+' fill="#ffffff15" stroke="white" stroke-width=".55"/><path d="M0 -7L2 -4H-2Z" fill="white"/>'+handle+'</g>'+markers;
  el('distance').textContent=trace.reduce((n,t)=>n+t.length,0).toFixed(1)+' in';
  const bad=trace.findIndex(t=>t.unreachable);
  el('swing-warning').hidden=bad<0;
  el('swing-warning').textContent=bad<0?'':'Step '+bad+': move the aiming point more than 5.5 in from the locked wheel, or switch sides.';
  el('copy').disabled=bad>=0;
  el('cpp').value=bad<0?Plan.code(steps):'';
}
function summary(s) {
  if(s.kind==='delay') return s.ms+' ms';
  return [Plan.xy(s.kind)?s.x+', '+s.y:'',Plan.facing(s.kind)?s.h+'°':'',Plan.swing(s.kind)?s.locked:'',s.reverse?'REV':''].filter(Boolean).join(' · ');
}
function editor() {
  const s=steps[selected], k=s.kind;
  const form=el('editor');
  form.replaceChildren();
  function number(key,title,min,max,step=1,disabled=false){
    const label=document.createElement('label');
    label.textContent=title;
    const input=document.createElement('input');
    Object.assign(input,{type:'number',min,max,step,value:s[key]??'',disabled,id:'param-'+key});
    if(key==='max') input.placeholder='Default (127)';
    input.onchange=()=>{
      if(key==='max' && !input.validity.badInput && input.value==='') return change(()=>s.max=null);
      const value=input.valueAsNumber;
      if(!input.validity.valid || !Number.isFinite(value)){
        input.value=s[key]??'';message('Use '+min+' to '+max+' for '+title+'.');return;
      }
      change(()=>{s[key]=value;if(key==='min'&&!value)s.exit=0;});
    };
    label.append(input);form.append(label);
  }
  if(selected){
    const select=document.createElement('select');
    select.setAttribute('aria-label','Movement type');
    for(const kind of Plan.kinds.slice(1)) select.add(new Option(kind==='delay'?'pros::delay':kind,kind));
    select.value=k;
    select.onchange=()=>change(()=>{
      const pose=Plan.trace(steps)[selected].pose;
      const next=Plan.step(select.value,Plan.xy(k)?s.x:Plan.round(pose.x),Plan.xy(k)?s.y:Plan.round(pose.y),pose.h);
      if(Plan.swing(select.value)&&Plan.swing(k))next.locked=s.locked;
      if(s.async===false && select.value!=='delay')next.async=false;
      steps[selected]=next;
    });
    form.append(select);
    if(Plan.swing(k)){
      const lock=document.createElement('select');
      lock.id='locked';
      lock.setAttribute('aria-label','Locked drivetrain side');
      lock.add(new Option('Lock left','LEFT'));
      lock.add(new Option('Lock right','RIGHT'));
      lock.value=s.locked;
      lock.onchange=()=>change(()=>s.locked=lock.value);
      form.append(lock);
    }
    if(Plan.xy(k)){
      const label=document.createElement('label');
      label.className='check';
      const box=document.createElement('input');
      box.type='checkbox';box.checked=s.reverse;
      box.onchange=()=>change(()=>s.reverse=box.checked);
      label.append(box,'Reverse');form.append(label);
    }
  }
  if(Plan.xy(k)){number('x','X · in',-72,72,.01);number('y','Y · in',-72,72,.01);}
  if(Plan.facing(k)) number('h','Heading · °',-360,360,.01);
  if(selected) number('ms',k==='delay'?'Wait · ms':'Timeout · ms',1,60000);
  if(selected&&k!=='delay'){
    const label=document.createElement('label');
    label.className='check';
    const box=document.createElement('input');
    box.type='checkbox';box.checked=s.async!==false;
    box.onchange=()=>change(()=>s.async=box.checked);
    label.append(box,'Async');form.append(label);
    number('max','Max speed',Math.max(1,s.min),127);
    number('min','Min speed',0,s.max??127);
    number('exit',Plan.drive(k)?'Early exit · in':'Early exit · °',0,144,.01,!s.min);
    if(k==='moveToPose')number('lead','Lead',0,1,.01);
  }
  el('help').textContent=!selected?'Start pose uses the robot’s turning center. Click the field to append a movement.':
    Plan.swing(k)?'Gold dot = locked wheel. Preview assumes an 11 in track width.'+(k==='swingToPoint'?' Reverse aims the rear at the target.':''):
    k==='delay'?'Pauses before the next command.':'A nonzero minimum speed enables early exit. '+(k==='turnToPoint'?'The numbered point is an aiming target.':'');
}
function render(){
  message('');
  el('count').textContent=steps.length-1;
  el('title').textContent=selected?'Step '+selected:'Start pose';
  el('up').disabled=selected<2;
  el('down').disabled=!selected||selected===steps.length-1;
  el('remove').disabled=!selected;
  el('undo').disabled=!past.length;el('redo').disabled=!future.length;
  const list=el('steps');
  list.replaceChildren();
  steps.forEach((s,i)=>{
    const b=document.createElement('button');
    b.setAttribute('aria-pressed',String(selected===i));
    b.innerHTML='<b>'+(i||'S')+'</b><span>'+s.kind+'</span><small>'+summary(s)+'</small>';
    b.onclick=()=>{selected=i;render();};
    list.append(b);
  });
  const active=list.children[selected];
  if(active.offsetTop-list.offsetTop<list.scrollTop||active.offsetTop-list.offsetTop+active.offsetHeight>list.scrollTop+list.clientHeight)
    list.scrollTop=active.offsetTop-list.offsetTop-list.clientHeight/2;
  editor();draw();
}

function pointer(e){
  const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(field.getScreenCTM().inverse());
  const grid=Number(el('snap').value);
  const snap=v=>Math.max(-72,Math.min(72,Plan.round(Math.round(v/grid)*grid)));
  return {x:snap(p.x),y:snap(-p.y),inside:Math.max(Math.abs(p.x),Math.abs(p.y))<=72};
}
field.onpointerdown=e=>{
  if(e.button!==0||drag)return;
  const p=pointer(e), marker=e.target.closest('[data-index]');
  if(!marker&&!p.inside)return;
  if(!marker&&steps.length>=500){message('Plan limit reached.');return;}
  const before=snapshot();
  let rotate=false;
  if(marker){
    selected=Number(marker.dataset.index);
    rotate=!!marker.dataset.rotate;
  }else{
    const k=el('tool').value, prev=Plan.trace(steps).at(-1).pose;
    rotate=k==='turnToHeading'||k==='swingToHeading';
    steps.push(Plan.step(k,p.x,p.y,Plan.bearing(prev,p)));
    selected=steps.length-1;
  }
  const path=Plan.trace(steps), item=path[selected];
  const swingHandle=rotate&&item.pivot&&marker;
  const origin=swingHandle?item.pivot:rotate&&item.pivot?path[selected-1].pose:item.pose;
  const angleOffset=swingHandle?Math.atan2(item.offset,12)*180/Math.PI:0;
  drag={before,id:e.pointerId,rotate,origin,angleOffset};
  field.setPointerCapture(e.pointerId);
  draw();
};
field.onpointermove=e=>{
  const p=pointer(e);
  el('cursor').textContent='X '+p.x+'   Y '+p.y;
  if(!drag||drag.id!==e.pointerId)return;
  const s=steps[selected];
  if(drag.rotate) s.h=Plan.wrap(Math.round(Plan.bearing(drag.origin,p)-drag.angleOffset));
  else {s.x=p.x;s.y=p.y;}
  draw();
};
field.onpointerup=e=>{
  if(!drag||drag.id!==e.pointerId)return;
  const before=drag.before;drag=null;commit(before);
};
field.onpointercancel=field.onlostpointercapture=()=>{
  if(drag){({steps,selected}=drag.before);drag=null;render();}
};
el('wait').onclick=()=>change(()=>{steps.push(Plan.step('delay'));selected=steps.length-1;});
el('up').onclick=()=>change(()=>{const s=steps.splice(selected,1)[0];steps.splice(--selected,0,s);});
el('down').onclick=()=>change(()=>{const s=steps.splice(selected,1)[0];steps.splice(++selected,0,s);});
el('remove').onclick=()=>change(()=>{steps.splice(selected,1);selected=Math.min(selected,steps.length-1);});
el('undo').onclick=()=>restore(past,future);
el('redo').onclick=()=>restore(future,past);
el('new').onclick=()=>change(()=>{steps=fresh();selected=0;});
el('copy').onclick=async()=>{
  const code=el('cpp');
  try {await navigator.clipboard.writeText(code.value);message('Copied LemLib code.');}
  catch {code.focus();code.select();message('Code selected. Press Ctrl+C to copy.');}
};
el('save').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(steps,null,2)],{type:'application/json'}));
  const a=document.createElement('a');
  a.download='override-route.json';a.href=url;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
el('import').onclick=()=>el('file').click();
el('file').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  e.target.value='';
  try {
    if(file.size>512000)throw Error('Plan is too large.');
    const data=JSON.parse(await file.text());
    Plan.validate(data);
    change(()=>{steps=data;selected=0;});
  }catch{message('Could not open this plan. Choose a saved planner JSON file.');}
};
document.addEventListener('keydown',e=>{
  if(drag||e.target.matches('input,select,textarea'))return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
    e.preventDefault();el(e.shiftKey?'redo':'undo').click();
  }else if(e.key==='Delete')el('remove').click();
});
try {
  const data=JSON.parse(localStorage.getItem(storageKey));
  if(data){Plan.validate(data);steps=data;}
}catch { /* The editor also works without browser storage. */ }
render();
