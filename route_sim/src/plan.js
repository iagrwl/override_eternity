// Coordinates are inches. LemLib uses clockwise degrees from +Y.
const Plan = (() => {
  const kinds = ['setPose','moveToPoint','moveToPose','turnToPoint','turnToHeading','swingToPoint','swingToHeading','delay'];
  const xy = k => ['setPose','moveToPoint','moveToPose','turnToPoint','swingToPoint'].includes(k);
  const facing = k => ['setPose','moveToPose','turnToHeading','swingToHeading'].includes(k);
  const swing = k => k==='swingToPoint'||k==='swingToHeading';
  const radius = 11/2; // inches, half the drivetrain track width in setup.hpp
  const drive = k => k === 'moveToPoint' || k === 'moveToPose';
  const round = v => Math.round(v*100)/100;
  const wrap = v => round((v%360+360)%360)%360;
  const bearing = (a,b) => wrap(Math.atan2(b.x-a.x,b.y-a.y)*180/Math.PI);
  const vector = (a,h,d) => ({x:a.x+d*Math.sin(h*Math.PI/180),y:a.y+d*Math.cos(h*Math.PI/180)});
  function step(kind,x=0,y=0,h=0) {
    return {kind,x,y,h,...(swing(kind)?{locked:'LEFT'}:{}),reverse:false,lead:0.6,max:null,min:0,exit:0,ms:kind==='delay'?250:drive(kind)?1500:800};
  }
  function validate(steps) {
    if (!Array.isArray(steps) || !steps.length || steps.length>500) throw Error('Use 1 to 500 steps.');
    steps.forEach((s,i) => {
      const inRange=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
      if (!s || !kinds.includes(s.kind) || (i===0)!==(s.kind==='setPose') ||
          (swing(s.kind)&&!['LEFT','RIGHT'].includes(s.locked)) ||
          (s.async!==undefined && typeof s.async!=='boolean') ||
          !inRange(s.x,-72,72)||!inRange(s.y,-72,72)||!inRange(s.h,-360,360)||
          !Number.isInteger(s.ms)||!inRange(s.ms,1,60000)||typeof s.reverse!=='boolean'||
          (s.max!=null && (!Number.isInteger(s.max)||!inRange(s.max,1,127)))||
          !Number.isInteger(s.min)||!inRange(s.min,0,s.max??127)||!inRange(s.lead,0,1)||!inRange(s.exit,0,144)||
          (s.exit>0 && !s.min)) throw Error('Invalid parameters at step '+(i+1));
    });
  }
  const literal = v => round(v)+(Number.isInteger(round(v))?'.0f':'f');
  function code(steps) {
    validate(steps);
    return steps.map(s=>{
      const k=s.kind;
      if(k==='delay') return 'pros::delay('+s.ms+');';
      const args=xy(k)?[round(s.x),round(s.y)]:[];
      if(facing(k)) args.push(wrap(s.h));
      if(swing(k)) args.push('lemlib::DriveSide::'+s.locked);
      if(k!=='setPose') {
        const opts=[];
        if(xy(k)&&s.reverse) opts.push('.forwards = false');
        if(k==='moveToPose') opts.push('.lead = '+literal(s.lead));
        if(s.max!=null) opts.push('.maxSpeed = '+s.max);
        if(s.min) opts.push('.minSpeed = '+s.min);
        if(s.exit) opts.push('.earlyExitRange = '+literal(s.exit));
        args.push(s.ms);
        if(opts.length || s.async===false) args.push('{'+opts.join(', ')+'}');
        if(s.async===false) args.push(false); // LemLib defaults to async.
      }
      return 'chassis.'+k+'('+args.join(', ')+');';
    }).join('\n');
  }
  function trace(steps) {
    let pose;
    return steps.map(s=>{
      const a=pose, k=s.kind;
      let pivot, offset, unreachable=false;
      if(!a) pose={x:s.x,y:s.y,h:wrap(s.h)};
      else if(k==='delay') pose={...a};
      else if(swing(k)){
        // The center stays a signed distance to the right of the locked wheel.
        offset=s.locked==='LEFT'?radius:-radius;
        pivot=vector(a,a.h+90,-offset);
        let h=wrap(s.h);
        if(k==='swingToPoint'){
          // The final line of sight is tangent to the center's circle.
          const distance=Math.hypot(s.x-pivot.x,s.y-pivot.y);
          unreachable=distance<=radius;
          const angle=Math.asin(offset/Math.max(radius,distance))*180/Math.PI;
          h=unreachable?a.h:wrap(bearing(pivot,s)+(s.reverse?180+angle:-angle));
        }
        pose={...vector(pivot,h+90,offset),h};
      }
      else {
        const h=facing(k)?wrap(s.h):a.x===s.x&&a.y===s.y?a.h:wrap(bearing(a,s)+(s.reverse?180:0));
        pose=drive(k)?{x:s.x,y:s.y,h}:{...a,h};
      }
      const points=[a||pose];
      if(pivot){
        const delta=(pose.h-a.h+540)%360-180;
        for(let j=1;j<40;j++)points.push(vector(pivot,a.h+90+delta*j/40,offset));
        points.push(pose);
        return {pose,points,pivot,offset,unreachable,length:Math.abs(delta)*Math.PI/180*radius};
      }
      if(drive(k)) {
        const d=Math.hypot(pose.x-a.x,pose.y-a.y)*s.lead/2*(s.reverse?-1:1);
        const b=vector(a,a.h,d), c=vector(pose,pose.h,-d);
        if(k==='moveToPose') for(let j=1;j<40;j++){
          const t=j/40,u=1-t;
          const at=p=>u**3*a[p]+3*u*u*t*b[p]+3*u*t*t*c[p]+t**3*pose[p];
          points.push({x:at('x'),y:at('y')});
        }
        points.push(pose);
      }
      const length=points.slice(1).reduce((sum,p,j)=>sum+Math.hypot(p.x-points[j].x,p.y-points[j].y),0);
      return {pose,points,length};
    });
  }
  // Progress is in steps, independent of real vehicle speed and PID settling.
  function preview(path,position) {
    const i=Math.ceil(position);
    if(i===position)return path[i].pose;
    const t=position-i+1, a=path[i-1].pose, {points,pose:b}=path[i];
    const h=wrap(a.h+((b.h-a.h+540)%360-180)*t);
    if(path[i].pivot)return {...vector(path[i].pivot,h+90,path[i].offset),h};
    if(points.length===1)return {...a,h};
    const j=t*(points.length-1), m=Math.floor(j), q=points[m], r=points[m+1];
    return {x:q.x+(r.x-q.x)*(j-m),y:q.y+(r.y-q.y)*(j-m),h};
  }
  return {kinds,xy,facing,drive,swing,step,round,wrap,bearing,vector,validate,code,trace,preview};
})();
if(typeof module!=='undefined') module.exports=Plan;
