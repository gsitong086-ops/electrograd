import fs from 'fs';
const p = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const out = process.argv[3];
const e = s => String(s == null ? '' : s).replace(/'/g, "''");

const cv = p.colleges.map(c => `('${e(c.id)}','${e(c.school_id)}','${e(c.name)}','${e(c.code)}','${e(c.source_site)}','已核验',now(),'${e(c.note)}',now())`).join(',');
fs.writeFileSync(out + 'colleges.sql',
  `insert into public.admission_colleges (id,school_id,name,code,source_site,status,verified_at,note,fetched_at) values ${cv}
on conflict (id) do update set name=excluded.name,code=excluded.code,source_site=excluded.source_site,note=excluded.note,verified_at=now();`, 'utf8');

const mv = p.majors.map(m => `('${e(m.id)}','${e(m.school_id)}','${e(m.college_id)}','${e(m.code)}','${e(m.name)}','${e(m.degree)}','${e(m.data_year)}','${e(m.source_site)}','已核验','${e(m.note)}',now())`).join(',');
fs.writeFileSync(out + 'majors.sql',
  `insert into public.admission_majors (id,school_id,college_id,code,name,degree,data_year,source_site,status,note,fetched_at) values ${mv}
on conflict (id) do update set college_id=excluded.college_id,code=excluded.code,name=excluded.name,degree=excluded.degree,data_year=excluded.data_year,source_site=excluded.source_site,note=excluded.note;`, 'utf8');

const dv = p.directions.map(d => `('${e(d.id)}','${e(d.major_id)}','${e(d.name)}','${e(d.data_year)}','已核验',now())`).join(',');
fs.writeFileSync(out + 'directions.sql',
  `insert into public.admission_directions (id,major_id,name,data_year,status,fetched_at) values ${dv}
on conflict (id) do update set name=excluded.name,data_year=excluded.data_year;`, 'utf8');

console.error('colleges', p.colleges.length, 'majors', p.majors.length, 'directions', p.directions.length);
