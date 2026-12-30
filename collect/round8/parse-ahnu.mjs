// 解析安徽师范大学 2027 硕士目录（本地 HTML）：学院 → 专业 → 方向。只读解析，不连库。
import fs from 'node:fs';
const SRC='D:/Fighting/ElectroGrad_MVP_0.1/ElectroGrad/collect/round8/html/ahnu_2027.html';
const html=fs.readFileSync(SRC,'utf8');
const clean=s=>String(s||'').replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const trs=[...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m=>[...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x=>clean(x[1])));

const colleges=[];
let cur=null, curMajor=null;
let majorCount=0, dirCount=0;
for(const tds of trs){
  if(!tds.length) continue;
  const t0=tds[0]||'';
  // 学院行：单列，形如 "002 教育科学学院"
  if(tds.length===1 && /^\d{3}\s/.test(t0)){
    const mm=t0.match(/^(\d{3})\s+(.+)$/);
    cur={code:mm[1],name:mm[2].trim(),majors:[],source:'https://yz.ahnu.edu.cn/info/1006/10276.htm'};
    colleges.push(cur); curMajor=null; continue;
  }
  // 专业行：第一列 "专业代码及名称："
  if(/专业代码及名称/.test(t0)){
    const raw=tds[1]||'';
    const mm=raw.match(/^(\d{6}|\d{4}[A-Z0-9]{2})\s+(.+)$/);
    if(!mm){ curMajor=null; continue; }
    let name=mm[2].trim();
    const isProf=/\[专业学位\]|（专业学位）/.test(name);
    name=name.replace(/\[专业学位\]|（专业学位）/g,'').trim();
    const degree=isProf||/[56]/.test(mm[1][2])?'专硕':'学硕';
    curMajor={code:mm[1],name,degree,note:isProf?'专业学位':'',dirs:[]};
    if(cur) cur.majors.push(curMajor); majorCount++;
    continue;
  }
  // 表头行跳过
  if(t0==='研究方向') continue;
  // 方向行：形如 "01 教育学原理"
  if(curMajor && /^\d{2}\s/.test(t0)){
    const dm=t0.match(/^(\d{2})\s+(.+)$/);
    if(!dm) continue;
    const study=tds[2]||'';
    const exam=tds[4]||'';
    const retest=tds[5]||'';
    curMajor.dirs.push({code:dm[1],name:dm[2].trim(),study,exam,retest});
    dirCount++;
  }
}

const out={source:'安徽师范大学 2027年硕士研究生招生专业目录',sourceUrl:'https://yz.ahnu.edu.cn/info/1006/10276.htm',year:'2027',colleges};
fs.writeFileSync('D:/Fighting/ElectroGrad_MVP_0.1/ElectroGrad/collect/round8/ahnu_parsed.json',JSON.stringify(out,null,2),'utf8');
console.log('colleges',colleges.length,'majors',majorCount,'dirs',dirCount);
const bad=[];
for(const c of colleges)for(const m of c.majors)if(!/^(\d{6}|\d{4}[A-Z0-9]{2})$/.test(m.code))bad.push(c.name+' '+m.code);
console.log('badCode',bad.length,bad.slice(0,8));
colleges.slice(0,3).forEach(c=>{console.log('\n==',c.code,c.name);c.majors.slice(0,4).forEach(m=>console.log(' ',m.code,m.name,m.degree,'['+m.dirs.length+']',m.dirs.map(d=>d.name).join('；')));});
