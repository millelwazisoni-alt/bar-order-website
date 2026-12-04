// Bar order-and-collect server. Run: npm install && npm start
try{process.loadEnvFile()}catch(e){} // loads settings from a .env file if present (Node 20.12+)
const express=require('express'),
Database=require('better-sqlite3'),
crypto=require('crypto'),
fs=require('fs'),
{Pool}=require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});
const PORT=process.env.PORT||3000,PIN=process.env.STAFF_PIN||'1234',BASE=process.env.BASE_URL||`http://localhost:${PORT}`,PROVIDER=process.env.PAYMENT_PROVIDER||'mock';
const db=new Database(process.env.DB_FILE||'bar.db');db.pragma('foreign_keys = ON');db.pragma('journal_mode = WAL');
if(!db.prepare("select 1 from sqlite_master where name='events'").get()){
  db.exec(fs.readFileSync(__dirname+'/schema.sql','utf8'));
  db.prepare("insert into events(id,name,event_date) values(1,?,date('now'))").run(process.env.EVENT_NAME||'My Event');
  db.prepare("insert into bars(id,event_id,name) values(1,1,?)").run(process.env.BAR_NAME||'Bar 1');
  const ins=db.prepare("insert into menu_items(event_id,name,category,price_cents,has_alcohol) values(1,?,?,?,?)");
  // EDIT YOUR MENU HERE (name, category, price in cents, 1 = alcohol). Only read on first run.
  [['Lager 440ml','Beer',4500,1],['Craft Pale Ale','Beer',6000,1],['Cider','Beer',5000,1],['Gin & tonic','Spirits',6500,1],['Water 500ml','Soft',2000,0]].forEach(m=>ins.run(...m));
}
const app=express();app.use(express.json({limit:'20kb'}));
app.disable('x-powered-by');
app.use((q,r,n)=>{r.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'});
  if(BASE.startsWith('https'))r.set('Strict-Transport-Security','max-age=15552000');
  if(q.path.startsWith('/api/'))r.set('Cache-Control','no-store');n();});
const now=()=>new Date().toISOString().replace(/\.\d+Z$/,'Z');
const paused=()=>db.prepare("select value from settings where key='paused'").get().value==='1';
const subs=new Set(),ping=()=>subs.forEach(r=>r.write('data: x\n\n'));
setInterval(()=>subs.forEach(r=>r.write(': ping\n\n')),25000);
app.get('/api/menu',(q,r)=>r.json({
  ...db.prepare('select e.name event,b.name bar from events e join bars b on b.event_id=e.id where e.id=1').get(),
  paused: paused(),
  items: db.prepare(`
    select id,name,category,price_cents,has_alcohol,image_url
    from menu_items
    where active=1 AND has_alcohol=0
    order by id
  `).all()
    
  app.get('/api/refreshments', async (q, r) => {
  try {
    const result = await pool.query(`
      SELECT id, name, category, price_cents, image_url
      FROM refreshments_catalog
      WHERE active = TRUE
      ORDER BY id
    `);

    r.json({ items: result.rows });
  } catch (error) {
    console.error('Refreshments catalogue error:', error);
    r.status(500).json({
      error: 'Refreshments catalogue unavailable'
    });
  }
});
}));

// Marks a payment paid and releases the order to the bar. Webhooks and staff both call this.
const markPaid=db.transaction((pid,method,ref)=>{
  const p=db.prepare('select * from payments where id=?').get(pid);if(!p||p.status!=='pending')return false;
  db.prepare("update payments set status='paid',method=?,provider_ref=coalesce(?,provider_ref),paid_at=? where id=?").run(method,ref||null,now(),pid);
  db.prepare("update orders set status='received' where id=? and status='awaiting_payment'").run(p.order_id);return true;});

// PAYMENT PROVIDER HOOK: returns the URL the guest is sent to in order to pay.
// 'mock' is a fake demo page. For Yoco/PayFast/Peach/Paystack, replace the throw with the provider's
// "create checkout" call (amount, success/return URL, your payment id as metadata), return its redirect URL,
// then verify its webhook in /api/webhook and call markPaid(paymentId,'card',providerRef).
async function checkout(pid,cents,no,ret){
  if(PROVIDER==='mock')return `${BASE}/mock-pay?p=${pid}&r=${encodeURIComponent(ret)}`;
  throw new Error('Payment provider not set up yet: see checkout() in server.js');}
app.post('/api/webhook',(q,r)=>r.sendStatus(501)); // TODO: verify provider signature, then markPaid(...)

app.get('/mock-pay',(q,r)=>{const p=db.prepare('select amount_cents a from payments where id=?').get(+q.query.p),ret=String(q.query.r||'');
  if(PROVIDER!=='mock'||!p||!ret.startsWith(BASE))return r.sendStatus(404);
  r.send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/style.css><main><h1>Demo payment</h1><p class=muted>Test mode: no money moves.</p><p class=big>R${(p.a/100).toFixed(2)}</p><button class=cta id=b>Pay (demo)</button></main><script>b.onclick=async()=>{await fetch('/api/mock-pay/${+q.query.p}',{method:'POST'});location=${JSON.stringify(ret).replace(/</g,'\\u003c')}}</script>`);});
app.post('/api/mock-pay/:id',(q,r)=>{if(PROVIDER!=='mock')return r.sendStatus(404);markPaid(+q.params.id,'card','mock');ping();r.json({ok:1});});

app.get('/api/menu',(q,r)=>r.json({...db.prepare('select e.name event,b.name bar from events e join bars b on b.event_id=e.id where e.id=1').get(),paused:paused(),
  items:db.prepare('select id,name,category,price_cents,has_alcohol from menu_items where active=1 order by id').all()}));

app.post('/api/orders',async(q,r)=>{try{
  const {channel,items,age_confirmed}=q.body||{},bad=m=>r.status(400).json({error:m});
  if(!['qr','kiosk'].includes(channel))return bad('Bad channel');
  if(paused())return r.status(503).json({error:'Ordering is paused. Please order at the bar.'});
  if(age_confirmed!==true)return bad('Please confirm you are 18 or older');
  if(!Array.isArray(items)||!items.length||items.length>30)return bad('Invalid order');
  const get=db.prepare('select * from menu_items where id=? and active=1');let lines=[],tot=0,units=0;
  for(const i of items){const m=get.get(Number(i.id)),qty=Number(i.qty);if(!m||!Number.isInteger(qty)||qty<1||qty>20)return bad('Invalid item');lines.push([m,qty]);tot+=m.price_cents*qty;units+=qty;}
  if(units>40)return bad('Too many items');
  const token=crypto.randomBytes(12).toString('hex');
  const res=db.transaction(()=>{ // prices always come from the database, never from the guest's phone
    const no=db.prepare('select coalesce(max(order_no),0)+1 n from orders where event_id=1 and bar_id=1').get().n;
    const o=db.prepare("insert into orders(event_id,bar_id,order_no,channel,age_confirmed,public_token,created_at) values(1,1,?,?,1,?,?)").run(no,channel,token,now()).lastInsertRowid;
    lines.forEach(([m,qty])=>db.prepare('insert into order_items(order_id,menu_item_id,item_name,unit_price_cents,qty) values(?,?,?,?,?)').run(o,m.id,m.name,m.price_cents,qty));
    const p=db.prepare("insert into payments(order_id,method,provider,amount_cents,status,paid_at) values(?,?,?,?,?,?)").run(o,'card',PROVIDER,tot,'pending',now()).lastInsertRowid;
    return {no,p};})();
  ping();const out={orderNo:res.no,total_cents:tot,token};
  if(channel==='qr')out.payUrl=await checkout(res.p,tot,res.no,`${BASE}/status.html?t=${token}`);
  r.json(out);
}catch(e){console.error(e);r.status(500).json({error:'Something went wrong. Please order at the bar.'});}});

app.get('/api/orders/:t',(q,r)=>{const o=db.prepare('select order_no,status from orders where public_token=?').get(q.params.t);o?r.json(o):r.sendStatus(404);});
app.get('/api/board',(q,r)=>r.json({
  ready:db.prepare("select order_no from orders where status='ready' order by ready_at").all().map(x=>x.order_no),
  preparing:db.prepare("select order_no from orders where status in ('received','preparing') order by id").all().map(x=>x.order_no)}));

const staff=(q,r,n)=>{const a=Buffer.from(q.get('x-staff-pin')||''),b=Buffer.from(PIN);a.length===b.length&&crypto.timingSafeEqual(a,b)?n():r.sendStatus(401);};
app.get('/api/staff/orders',staff,(q,r)=>r.json(db.prepare(`select o.id,o.order_no,o.channel,o.status,o.created_at,group_concat(oi.qty||' × '||oi.item_name,', ') items,max(m.has_alcohol) alcohol
  from orders o join order_items oi on oi.order_id=o.id join menu_items m on m.id=oi.menu_item_id where o.status not in ('collected','cancelled') group by o.id order by o.created_at`).all()));
app.get('/api/staff/menu',staff,(q,r)=>r.json({paused:paused(),items:db.prepare('select id,name,active from menu_items order by id').all()}));
app.post('/api/staff/paused',staff,(q,r)=>{db.prepare("update settings set value=? where key='paused'").run(q.body.paused?'1':'0');ping();r.json({ok:1});});
app.post('/api/staff/menu/:id',staff,(q,r)=>{db.prepare('update menu_items set active=? where id=?').run(q.body.active?1:0,+q.params.id);ping();r.json({ok:1});});
app.post('/api/staff/orders/:id/:a',staff,(q,r)=>{
  const o=db.prepare('select * from orders where id=?').get(+q.params.id);if(!o)return r.sendStatus(404);
  const a=q.params.a,p=db.prepare('select * from payments where order_id=? order by id desc').get(o.id),t=now(),bad=m=>r.status(409).json({error:m||'Not allowed for this order'});
  const T={start:['received','preparing','preparing_at'],ready:['preparing','ready','ready_at'],collect:['ready','collected','collected_at']};
  if(a==='paid'){if(o.status!=='awaiting_payment'||!markPaid(p.id,'card','terminal'))return bad();}
  else if(a==='cancel'){if(o.status!=='awaiting_payment')return bad();db.prepare("update orders set status='cancelled' where id=?").run(o.id);db.prepare("update payments set status='failed' where id=?").run(p.id);}
  else if(a==='refund'){if(!['received','preparing','ready'].includes(o.status))return bad();
    db.transaction(()=>{db.prepare("update orders set status='cancelled' where id=?").run(o.id);db.prepare("update payments set status='refunded' where id=?").run(p.id);
      db.prepare('insert into refunds(payment_id,amount_cents,reason,created_at) values(?,?,?,?)').run(p.id,p.amount_cents,'cancelled by staff',t);})();} // records the refund; money goes back via your provider dashboard
  else if(T[a]){const [from,to,col]=T[a];if(o.status!==from)return bad();
    const alc=db.prepare('select 1 from order_items oi join menu_items m on m.id=oi.menu_item_id where oi.order_id=? and m.has_alcohol=1').get(o.id);
    if(a==='collect'&&alc&&q.body.id_checked!==true)return bad('Check ID before handing over alcohol');
    db.prepare(`update orders set status=?,${col}=?,id_checked=? where id=?`).run(to,t,a==='collect'&&alc?1:o.id_checked,o.id);}
  else return r.sendStatus(404);
  ping();r.json({ok:1});});

app.use(express.static(__dirname+'/public'));
app.listen(PORT,()=>{console.log(`Running at ${BASE}  (payments: ${PROVIDER})`);if(PIN==='1234')console.log('WARNING: set a real STAFF_PIN before using this at an event');});
