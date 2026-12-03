// End-to-end check of the order flow against a temporary database. Run: npm test
const {spawn}=require('child_process'),os=require('os'),path=require('path'),fs=require('fs'),assert=require('assert');
const PORT=3099,B=`http://localhost:${PORT}`,DB=path.join(os.tmpdir(),`bar-test-${Date.now()}.db`);
const srv=spawn(process.execPath,['server.js'],{env:{...process.env,PORT,STAFF_PIN:'test-pin',DB_FILE:DB,PAYMENT_PROVIDER:'mock',BASE_URL:B},stdio:'ignore'});
const call=async(p,o={})=>{const r=await fetch(B+p,{method:o.method,headers:{'Content-Type':'application/json',...(o.h||{})},body:o.body&&JSON.stringify(o.body)});return{s:r.status,j:await r.json().catch(()=>null)};};
const H={'x-staff-pin':'test-pin'},post=(p,body={},h=H)=>call(p,{method:'POST',body,h}),order=(b)=>call('/api/orders',{method:'POST',body:b});
(async()=>{try{
  for(let i=0;i<50;i++){try{await fetch(B+'/api/menu');break;}catch(e){await new Promise(r=>setTimeout(r,200));}}
  const menu=(await call('/api/menu')).j;assert(menu.items.length>0,'menu loads');
  assert.equal((await order({channel:'qr',age_confirmed:false,items:[{id:1,qty:1}]})).s,400,'age confirmation required');
  assert.equal((await order({channel:'qr',age_confirmed:true,items:[{id:9999,qty:1}]})).s,400,'unknown item rejected');
  assert.equal((await order({channel:'qr',age_confirmed:true,items:[{id:1,qty:-3}]})).s,400,'bad quantity rejected');
  const q=(await order({channel:'qr',age_confirmed:true,items:[{id:1,qty:2},{id:5,qty:1}]})).j;
  assert(q.payUrl&&q.total_cents===11000,'qr order total comes from the database');
  assert.equal((await call('/api/staff/orders')).s,401,'staff api needs the pin');
  await call('/api/mock-pay/'+new URL(q.payUrl).searchParams.get('p'),{method:'POST'});
  let list=(await call('/api/staff/orders',{h:H})).j,o=list.find(x=>x.order_no===q.orderNo);assert.equal(o.status,'received','paid order reaches the bar');
  assert.equal((await post(`/api/staff/orders/${o.id}/ready`)).s,409,'cannot skip a step');
  await post(`/api/staff/orders/${o.id}/start`);await post(`/api/staff/orders/${o.id}/ready`);
  assert.deepEqual((await call('/api/board')).j.ready,[q.orderNo],'board shows ready order');
  assert.equal((await post(`/api/staff/orders/${o.id}/collect`)).s,409,'alcohol needs an ID check');
  assert.equal((await post(`/api/staff/orders/${o.id}/collect`,{id_checked:true})).s,200,'collect after ID check');
  const k=(await order({channel:'kiosk',age_confirmed:true,items:[{id:4,qty:1}]})).j;assert(!k.payUrl,'kiosk pays at the machine');
  list=(await call('/api/staff/orders',{h:H})).j;const ko=list.find(x=>x.order_no===k.orderNo);assert.equal(ko.status,'awaiting_payment');
  assert.equal((await post(`/api/staff/orders/${ko.id}/paid`)).s,200,'staff confirm card machine payment');
  await post('/api/staff/paused',{paused:true});assert.equal((await order({channel:'qr',age_confirmed:true,items:[{id:1,qty:1}]})).s,503,'paused blocks orders');
  console.log('All checks passed');
}catch(e){console.error('FAILED:',e.message);process.exitCode=1;}finally{srv.kill();for(const f of [DB,DB+'-wal',DB+'-shm'])fs.rmSync(f,{force:true});}})();
