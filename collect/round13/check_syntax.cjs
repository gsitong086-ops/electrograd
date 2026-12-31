const fs=require('fs'),vm=require('vm');
const root='D:\\Fighting\\ElectroGrad_MVP_0.1\\ElectroGrad\\.tools\\deploy';
const html=fs.readFileSync(root+'\\index.html','utf8');
const re=/<script\b[^>]*>([\s\S]*?)<\/script>/g;
let m,i=0,err=0;
while((m=re.exec(html))){
  i++;
  const code=m[1];
  try{ new vm.Script(code,{filename:`inline-${i}.js`}); console.log(`script #${i} OK (${code.length} chars)`); }
  catch(e){ err++; console.error(`script #${i} SYNTAX ERROR:`,e.message); }
}
console.log(err? `FAIL ${err} block(s)`:'ALL SYNTAX OK');
process.exit(err?1:0);
