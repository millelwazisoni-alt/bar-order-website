// Makes print-ready QR codes for your site. Usage: npm run qr   (uses BASE_URL from .env)  or  node scripts/make-qr.js https://orders.yourdomain.co.za
try{process.loadEnvFile()}catch(e){}
const QR=require('qrcode'),fs=require('fs');
const base=(process.argv[2]||process.env.BASE_URL||'').replace(/\/$/,'');
if(!base.startsWith('https://')){console.error('Give your public https address, e.g. https://orders.yourdomain.co.za');process.exit(1);}
(async()=>{fs.mkdirSync('qr',{recursive:true});const url=base+'/order.html',o={errorCorrectionLevel:'M',margin:4};
  await QR.toFile('qr/qr-order.png',url,{...o,width:1200});fs.writeFileSync('qr/qr-order.svg',await QR.toString(url,{...o,type:'svg'}));
  console.log('Wrote qr/qr-order.png and qr/qr-order.svg for',url);})();
