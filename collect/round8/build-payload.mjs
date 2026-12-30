// 将北师大解析结果生成入库载荷（确定性 id，幂等重跑）。只读解析 JSON，不连库。
import fs from 'node:fs';
const SRC='D:/Fighting/ElectroGrad_MVP_0.1/ElectroGrad/collect/round8/bnu_parsed.json';
const o=JSON.parse(fs.readFileSync(SRC,'utf8'));

const SCHOOL_ID='725dd6bf2';   // 北京师范大学（admission_schools.id）
const SCHOOL_CODE='10027';
const YEAR='2027';

function djb2(parts){
  const data=Buffer.from(parts.join('|'));
  let h=5381;
  for(const b of data) h=((h<<5)+h+b)&0x7fffffff;
  return h.toString(16).padStart(8,'0')+parts.length.toString(16);
}
const esc=s=>String(s==null?'':s).replace(/'/g,"''");

const colleges=[], majors=[], directions=[];
for(const c of o.colleges){
  const cid='clg_'+djb2([SCHOOL_ID,c.code]);
  colleges.push({id:cid,school_id:SCHOOL_ID,name:c.name,code:c.code,source_site:c.source,note:'北京师范大学2027硕士目录 · 院系代码 '+c.code});
  for(const m of c.majors){
    const mid='maj_'+djb2([SCHOOL_ID,c.code,m.code,m.name,YEAR]);
    // 汇总本专业非空初试/复试科目（去重，去除“同上”继承）
    const clean=s=>String(s||'').trim().replace(/^同上$/,'').trim();
    const exams=[...new Set(m.dirs.map(d=>clean(d.exam)).filter(Boolean))];
    const retests=[...new Set(m.dirs.map(d=>clean(d.retest)).filter(Boolean))];
    const note=[m.note, exams.length?'初试科目：'+exams.join('；'):'', retests.length?'复试科目：'+retests.join('；'):''].filter(Boolean).join(' | ');
    majors.push({id:mid,school_id:SCHOOL_ID,college_id:cid,code:m.code,name:m.name,degree:m.degree,data_year:YEAR,source_site:c.source,note});
    for(const d of m.dirs){
      const did='dir_'+djb2([mid,d.code,d.name,YEAR]);
      directions.push({id:did,major_id:mid,name:d.name,data_year:YEAR,note:'学习方式：'+(d.study||'')});
    }
  }
}
const payload={source:o.source,school_id:SCHOOL_ID,school_code:SCHOOL_CODE,year:YEAR,colleges,majors,directions};
fs.writeFileSync('D:/Fighting/ElectroGrad_MVP_0.1/ElectroGrad/collect/round8/bnu_payload.json',JSON.stringify(payload,null,2),'utf8');
console.log('colleges',colleges.length,'majors',majors.length,'directions',directions.length);
// 科目覆盖率
const majWithExam=majors.filter(m=>/初试科目/.test(m.note)).length;
console.log('majors with exam subjects',majWithExam);
console.log('sample major',JSON.stringify(majors.find(x=>x.code==='081200')));
