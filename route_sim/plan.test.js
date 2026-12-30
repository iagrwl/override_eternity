const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('./src/plan');
const start=P.step('setPose',-61.5,0,90);
test('swing preview follows the locked wheel and carries the endpoint forward',()=>{
  for(const locked of ['LEFT','RIGHT']){
    const s={...P.step('swingToHeading',0,0,90),locked};
    const path=P.trace([P.step('setPose'),s,P.step('delay')]);
    const sign=locked==='LEFT'?-1:1;
    assert.ok(Math.abs(path[1].pose.x-sign*5.5)<1e-8);
    assert.ok(Math.abs(path[1].pose.y-sign*5.5)<1e-8);
    assert.deepEqual(path[2].pose,path[1].pose);
    const p=P.preview(path,0.5);
    assert.equal(p.h,45);
    assert.ok(Math.abs(Math.hypot(p.x-sign*5.5,p.y)-5.5)<1e-8);
    assert.ok(P.code([start,s]).includes('swingToHeading(90, lemlib::DriveSide::'+locked+', 800'));
  }
});
test('swing to point aligns the front or rear at the end of the arc',()=>{
  for(const locked of ['LEFT','RIGHT'])for(const reverse of [false,true]){
    const s={...P.step('swingToPoint',20,30),locked,reverse};
    const {pose}=P.trace([P.step('setPose'),s])[1];
    const heading=P.wrap(pose.h+(reverse?180:0));
    assert.ok(Math.abs(P.bearing(pose,s)-heading)<0.03);
    const code=P.code([start,s]);
    assert.ok(code.includes('swingToPoint(20, 30, lemlib::DriveSide::'+locked));
    assert.equal(code.includes('.forwards = false'),reverse);
  }
  assert.ok(P.trace([P.step('setPose'),P.step('swingToPoint',-5,0)])[1].unreachable);
  assert.throws(()=>P.code([start,{...P.step('swingToPoint'),locked:'bad'}]));
});
test('preview interpolates the short turn through north and stops at targets',()=>{
  const path=P.trace([P.step('setPose',0,0,350),P.step('turnToHeading',0,0,10),P.step('moveToPoint',0,12)]);
  assert.deepEqual(P.preview(path,0.5),{x:0,y:0,h:0});
  assert.equal(P.preview(path,1.5).y,6);
  assert.deepEqual(P.preview(path,2),path[2].pose);
});
test('LemLib uses clockwise degrees from +Y',()=>{
  const a={x:0,y:0};
  assert.deepEqual([[0,1],[1,0],[0,-1],[-1,0]].map(([x,y])=>P.bearing(a,{x,y})),[0,90,180,270]);
});
test('all movements default to LemLib async with optional blocking',()=>{
  for(const kind of P.kinds.slice(1,-1)){
    const s=P.step(kind);
    assert.doesNotMatch(P.code([start,s]),/maxSpeed|, false\);/);
    assert.match(P.code([start,{...s,max:80}]),/\.maxSpeed = 80/);
    assert.match(P.code([start,{...s,async:false}]),/\}, false\);$/);
  }
});
test('blank max speed keeps only required arguments and explicit options',()=>{
  const s=P.step('moveToPoint',24,36);
  const line=opts=>P.code([start,{...s,...opts}]).split('\n')[1];
  assert.equal(line({}),'chassis.moveToPoint(24, 36, 1500);');
  assert.equal(line({async:false}),'chassis.moveToPoint(24, 36, 1500, {}, false);');
  assert.equal(line({min:90}),'chassis.moveToPoint(24, 36, 1500, {.minSpeed = 90});');
  assert.throws(()=>line({max:0}));
});
test('blocking C++ and reverse moves',()=>{
  const s={...P.step('moveToPose',-48,-24,180),async:false,max:80,reverse:true,lead:0.48,min:30,exit:3};
  assert.equal(P.code([start,s,P.step('delay')]),[
    'chassis.setPose(-61.5, 0, 90);',
    'chassis.moveToPose(-48, -24, 180, 1500, {.forwards = false, .lead = 0.48f, .maxSpeed = 80, .minSpeed = 30, .earlyExitRange = 3.0f}, false);',
    'pros::delay(250);'].join('\n'));
});
test('turn targets and pauses never translate the robot',()=>{
  const path=P.trace([start,P.step('turnToPoint',-61.5,20),P.step('delay'),P.step('turnToHeading',0,0,-90),
    {...P.step('moveToPoint',-49.5,0),reverse:true}]);
  assert.deepEqual(path.map(p=>p.pose.h),[90,0,0,270,270]);
  assert.deepEqual(path.map(p=>p.length),[0,0,0,0,12]);
});
test('bad imports and ineffective early exit are rejected',()=>{
  for(const fields of [{kind:'foo'},{x:Infinity},{min:100,max:80},{min:128},{exit:3},{max:0},{h:'text'}])
    assert.throws(()=>P.code([start,{...P.step('moveToPoint'),...fields}]));
});
