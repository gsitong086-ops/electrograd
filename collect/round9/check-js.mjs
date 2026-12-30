import fs from 'node:fs';
import { execSync } from 'node:child_process';
const html=fs.readFileSync('D:/Fighting/ElectroGrad_MVP_0.1/ElectroGrad/.tools/deploy/index.html','utf8');
const blocks=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
console.log('script blocks',blocks.length);
let ok=true;
blocks.forEach((b,i)=>{
  if(!b.trim())return;
  const f=`D:/Fighting/ElectroGrad_MVP_0.1/ElectroGrad/collect/round9/_chk${i}.js`;
  fs.writeFileSync(f,b);
  try{ execSync(`node --check "${f}"`,{stdio:'pipe'}); console.log(`block ${i} OK`); }
  catch(e){ ok=false; console.log(`block ${i} FAIL`, String(e.message).slice(0,200)); }
});
process.exit(ok?0:1);
