import fs from 'fs';
const root='D:/Fighting/ElectroGrad_MVP_0.1/ElectroGrad/collect/round9/';
const schools=JSON.parse(fs.readFileSync(root+'schools_snapshot.json','utf8'));
const cols=JSON.parse(fs.readFileSync(root+'colleges_snapshot.json','utf8'));
const maj=JSON.parse(fs.readFileSync(root+'majors_snapshot.json','utf8'));
const dirs=JSON.parse(fs.readFileSync(root+'dirs_snapshot.json','utf8'));

const colBySchool={}, majBySchool={}, dirByMaj={};
for(const c of cols) (colBySchool[c.school_id]=colBySchool[c.school_id]||[]).push(c.id);
for(const m of maj) (majBySchool[m.school_id]=majBySchool[m.school_id]||[]).push(m.id);
for(const d of dirs){ dirByMaj[d.major_id]=(dirByMaj[d.major_id]||0)+1; }

const out=schools.map(s=>{
  const mids=majBySchool[s.id]||[];
  const dc=mids.reduce((a,id)=>a+(dirByMaj[id]||0),0);
  return {
    id:s.id, name:s.name, region:s.region, code:s.code, dataYear:s.data_year,
    website:s.website||'', grad_site:s.grad_site||'', notice_url:s.notice_url||'',
    colleges:(colBySchool[s.id]||[]).length, majors:mids.length, dirs:dc,
    pending: s.id==='2a29e0e52' ? '待入库：2027目录 19学院/119专业/258方向（SQL 就绪，写库通道阻塞）' : ''
  };
});

const stat={
  schools:out.length,
  website:out.filter(x=>x.website).length,
  grad_site:out.filter(x=>x.grad_site).length,
  notice_url:out.filter(x=>x.notice_url).length,
  withCatalog:out.filter(x=>x.majors>0).length,
  colleges:cols.length, majors:maj.length, directions:dirs.length,
  missingWebsite:out.filter(x=>!x.website).map(x=>x.name),
  missingGrad:out.filter(x=>!x.grad_site).map(x=>x.name),
  missingNotice:out.filter(x=>!x.notice_url).map(x=>x.name),
  missingCatalog:out.filter(x=>x.majors===0).map(x=>x.name),
};
fs.writeFileSync(root+'gap_after_round9.json',JSON.stringify({stat,rows:out},null,2),'utf8');
console.log(JSON.stringify(stat,null,2));
