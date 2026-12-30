// 解析北师大 2027 硕士目录：学院 → 专业 → 方向（本地只读抓取，输出 JSON 供核对）
import https from 'node:https';
import fs from 'node:fs';

function get(url, timeout=12000){return new Promise(res=>{const r=https.get(url,{headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'},timeout},x=>{const c=[];x.on('data',d=>c.push(d));x.on('end',()=>res({status:x.statusCode,buf:Buffer.concat(c)}));});r.on('error',e=>res({status:0,err:e.message}));r.on('timeout',()=>{r.destroy();res({status:0,err:'timeout'});});});}

const clean=s=>String(s||'').replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const base='https://yz.bnu.edu.cn/content/zyml/2027/';

const home=await get(base+'ssyx.html');
const homeHtml=home.buf.toString('utf8');
const collegeLinks=[...homeHtml.matchAll(/<a target="_blank" href="(ssxx_yxsm-\d+\.html)">([^<]+)<\/a>/g)].map(m=>({href:m[1],label:m[2].trim()}));

const schools=[];
let majorCount=0, dirCount=0, fetchFail=[];

for(const c of collegeLinks){
  const r=await get(base+c.href);
  if(r.status!==200||!r.buf.length){fetchFail.push(c.label+' '+r.status);continue;}
  const html=r.buf.toString('utf8');
  const trs=[...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m=>({cls:(m[0].match(/class="([^"]*)"/)||[])[1]||'',cells:[...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x=>clean(x[1]))}));
  const college={name:c.label.replace(/^\d{3}/,''), code:c.label.slice(0,3), majors:[], source:base+c.href};
  let curMajor=null; let lastExam='', lastRetest='';
  const majorRe=/^(\d{6}|\d{4}[A-Z0-9]{2})(.+)/;   // 6位专业代码，兼容自设代码（如 0259S1）
  const dirRe=/^(\d{2})(.+)/;
  for(const tr of trs){
    const t0=tr.cells[0]||'';
    const code6=t0.match(majorRe);
    const dir2=t0.match(dirRe);
    if(code6 && /active/.test(tr.cls)){
      const note=tr.cells[5]||'';
      const degree=/专业学位/.test(note)?'专硕':(/学术学位/.test(note)?'学硕':(/[56]/.test(code6[1][2])?'专硕':'学硕'));
      curMajor={code:code6[1],name:code6[2].trim(),degree,note,dirs:[]};
      college.majors.push(curMajor); majorCount++;
      lastExam=''; lastRetest='';
    }else if(curMajor && dir2 && !code6){
      const exam=(tr.cells[3]||'').replace(/^同上$/,'')||lastExam;
      const retest=(tr.cells[4]||'').replace(/^同上$/,'')||lastRetest;
      lastExam=tr.cells[3]||lastExam; lastRetest=tr.cells[4]||lastRetest;
      curMajor.dirs.push({code:dir2[1],name:dir2[2].trim(),study:tr.cells[1]||'',exam,retest});
      dirCount++;
    }
  }
  schools.push(college);
}

const out={source:'北京师范大学 2027年硕士研究生招生专业目录', sourceUrl:base+'ssyx.html', year:'2027', colleges:schools};
fs.writeFileSync('D:/Fighting/ElectroGrad_MVP_0.1/ElectroGrad/collect/round8/bnu_parsed.json',JSON.stringify(out,null,2),'utf8');
console.log('colleges',schools.length,'majors',majorCount,'dirs',dirCount,'fail',fetchFail.length);
fetchFail.forEach(f=>console.log(' FAIL',f));
// 抽样：人工智能学院 + 统计学院
const sample=schools.find(s=>s.code==='040');
console.log('\n== 040 人工智能学院 ==');
sample.majors.forEach(m=>console.log(m.code,m.name,m.degree,'dirs='+m.dirs.length,'|',m.dirs.map(d=>d.name).join('；')));
