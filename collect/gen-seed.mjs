// 由 collect.mjs 产物生成：把真实采集条目打包为前端可直接加载的本地种子脚本
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rawInfos = JSON.parse(fs.readFileSync(path.join(__dirname, 'collected_infos.json'), 'utf8'));
const schools = JSON.parse(fs.readFileSync(path.join(__dirname, 'collected_schools.json'), 'utf8'));

// 电子科学与技术（工学·电子信息类）相关性过滤，规则与前端 isRelevantInfo 保持一致
const IRRELEVANT_KEYWORDS = [
  '法学','法律','政法','仲裁','律师',
  '医科','医学','中医','中医药','药学','药大','临床','护理','口腔','生命科学',
  '财经','会计','审计','工商','金融','贸易','对外经济','商务','税务',
  '农业','农学','林业','林大','林学','海洋','渔业','水产','食品','动物','兽医','园艺','科技小院','农业农村部',
  '音乐','美术','艺术','戏剧','影视','舞蹈','书法','传媒','传播','新闻',
  '师范','师范生','教师培养','国优计划','思政骨干','思想政治','骨干','汉语','文学','历史','哲学','教育综合',
  '海军','陆军','空军','军事','国防','警官',
  '劳动关系','国际关系','资助','助学贷款','奖学金','奖助学金','士兵专项','疫情防控','疫情','防疫','教育事业','教育工作会议','宿舍建设','一带一路','警示教育','基层就业','医疗保障','资助热线','困难学生',
  '习近平总书记','党组传达学习','重要讲话','重要指示'
];
const IRRELEVANT_LINE_DISCIPLINES = ['哲学','经济学','法学','教育学','文学','历史','医学','军事','管理学','艺术','农学','农业'];
function relevant(title){
  const t=String(title||'');
  if(!t) return false;
  if(/<a\s|href=|<\/a>/.test(t)) return false;
  if(/国家线|分数线/.test(t)) return !IRRELEVANT_LINE_DISCIPLINES.some(k=>t.includes(k));
  return !IRRELEVANT_KEYWORDS.some(k=>t.includes(k));
}
const infos = rawInfos.filter(x=>relevant(x.title));

// 择校库：剔除医药/政法公安/财经/农林/艺术/师范/语言/体育/军事等无电子相关专业的门类院校
const IRRELEVANT_SCHOOL_KEYWORDS = [
  '医科','医学','中医','中医药','药学','药科','口腔','护理','临床','医学院',
  '政法','法律','警察','警官','公安','刑事',
  '财经','会计','审计','金融','贸易','对外经济','商务','税务','工商',
  '农业','农学','农林','林业','林学','渔业','水产','兽医','动物','园艺','食品','烟草',
  '音乐','美术','艺术','戏剧','影视','电影','舞蹈','书法','传媒','传播','戏曲','陶瓷','工艺美术',
  '师范','外国语','外语','体育','女子','党校','社会主义学院','青年政治',
  '国际关系','国际问题','经济学院','财政经济','管理学院','经济贸易',
  '海军','陆军','空军','火箭军','战略支援','信息支援','联勤保障','武警','军事','国防','炮兵','航空兵','军医'
];
function relevantSchool(name){
  const t=String(name||'');
  if(!t) return false;
  return !IRRELEVANT_SCHOOL_KEYWORDS.some(k=>t.includes(k));
}
const relevantSchools = schools.filter(x=>relevantSchool(x.name));

const seed = { version: 2, infos, schools: relevantSchools };
const out = `// 自动生成，请勿手改；数据来自 collect.mjs 对研招网公开栏目的真实采集
window.__EG_SEED__ = ${JSON.stringify(seed)};
`;
fs.writeFileSync(path.join(__dirname, 'seed.js'), out, 'utf8');
console.log(`seed.js 已生成：信息 ${infos.length} 条（过滤前 ${rawInfos.length}），院校 ${relevantSchools.length} 所（过滤前 ${schools.length}）`);
