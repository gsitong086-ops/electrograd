import fs from 'node:fs';
const o=JSON.parse(fs.readFileSync('D:/Fighting/ElectroGrad_MVP_0.1/ElectroGrad/collect/round8/bnu_parsed.json','utf8'));
let badCode=[], emptyName=[], emptyDir=[], totalMaj=0,totalDir=0;
const codes=new Set();
for(const c of o.colleges){
  if(!c.name){badCode.push('college empty: '+c.code);}
  for(const m of c.majors){
    totalMaj++; codes.add(m.code);
    if(!/^(\d{6}|\d{4}[A-Z0-9]{2})$/.test(m.code)) badCode.push(c.name+' badcode='+m.code);
    if(!m.name) emptyName.push(c.name+' '+m.code);
    if(!m.dirs.length) emptyDir.push(c.name+' '+m.code+' '+m.name);
    for(const d of m.dirs){totalDir++; if(!d.name) emptyDir.push('empty dir '+c.name+' '+m.code);}
  }
}
console.log('colleges',o.colleges.length,'majors',totalMaj,'uniqueCodes',codes.size,'dirs',totalDir);
console.log('badCode',badCode.length, badCode.slice(0,10));
console.log('emptyName',emptyName.length,emptyName.slice(0,10));
console.log('majorsWithoutDir',emptyDir.length,emptyDir.slice(0,10));
// 抽查两个学院
for(const cc of ['015','050','001']){
  const c=o.colleges.find(x=>x.code===cc);
  console.log('\n==',c.code,c.name);
  c.majors.forEach(m=>console.log(' ',m.code,m.name,m.degree,'dirs='+m.dirs.length));
}
