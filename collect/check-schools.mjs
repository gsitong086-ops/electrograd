import fs from 'fs';
const s = JSON.parse(fs.readFileSync('collected_schools.json','utf8'));
const bad = s.filter(x => /通知|规定|办法|意见|公告|名单|工作|管理|改革|资助|工程|学位/.test(x.name));
console.log('总数:', s.length);
console.log('疑似异常:', JSON.stringify(bad.map(x=>x.name), null, 1));
console.log('全部校名:');
console.log(s.map(x=>x.name).join('、'));
