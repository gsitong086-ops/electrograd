// 生成 70 校官方入口核验清单 CSV（本地，不写云端）
// 口径：仅登记本轮经检索来源（研招章程/研招网公告自报域名）+ 脚本实际访问 200 的入口；
// 412/WAF 拦截、标题动态渲染未能在脚本确认归属的，标待核验；官网主站本轮未逐一核验，留空。
import fs from 'fs';
import path from 'path';

const ROOT = 'D:\\Fighting\\ElectroGrad_MVP_0.1\\ElectroGrad';
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'backup_20261228_final', 'schools_raw.json'), 'utf8'));

// 已核验：200 可达，域名来自研招章程/研招网公告自报；grad=研究生院, yz=研究生招生网
const verified = {
  '北京大学':       { grad: 'https://grs.pku.edu.cn/',            yz: 'https://admission.pku.edu.cn/',      gradNote: '200 标题=北京大学研究生院', yzNote: '200 标题=北京大学研究生招生网' },
  '清华大学':       { grad: '',                                    yz: 'https://yz.tsinghua.edu.cn/',       yzNote: '200 标题=清华研究生招生网' },
  '中国人民大学':   { grad: 'https://grs.ruc.edu.cn/',            yz: 'https://pgs.ruc.edu.cn/',           gradNote: '200 标题动态渲染，章程自报域名', yzNote: '200 标题=人大研招网' },
  '北京师范大学':   { grad: '',                                    yz: 'https://yz.bnu.edu.cn/',            yzNote: '200 标题=北京师范大学研究生招生网' },
  '上海交通大学':   { grad: '',                                    yz: 'https://yzb.sjtu.edu.cn/',          yzNote: '200 标题=上海交通大学研究生招生网' },
  '浙江大学':       { grad: 'http://www.grs.zju.edu.cn/',         yz: '',                                    gradNote: '200 标题=浙江大学研究生院' },
  '武汉大学':       { grad: 'https://gs.whu.edu.cn/',             yz: 'https://wdyz.whu.edu.cn/',          gradNote: '200 标题=武汉大学研究生院', yzNote: '200 标题=武汉大学研究生招生信息网' },
  '四川大学':       { grad: '',                                    yz: 'https://yz.scu.edu.cn/',            yzNote: '200 标题=四川大学研究生招生信息网' },
  '山东大学':       { grad: '',                                    yz: 'https://www.yz.sdu.edu.cn/',        yzNote: '200 标题=山东大学研究生招生信息网' },
  '厦门大学':       { grad: 'https://gs.xmu.edu.cn/',             yz: 'https://zs.xmu.edu.cn/',            gradNote: '200 标题=厦门大学研究生院', yzNote: '200 标题=厦门大学招生网' },
  '西安交通大学':   { grad: 'https://gs.xjtu.edu.cn/',            yz: 'https://yz.xjtu.edu.cn/',           gradNote: '200 标题动态渲染，章程自报域名', yzNote: '200 标题动态渲染，章程自报域名' },
  '重庆大学':       { grad: '',                                    yz: 'https://yz.cqu.edu.cn/',            yzNote: '200 标题=重庆大学研究生招生信息网' },
  '湖南大学':       { grad: 'https://gra.hnu.edu.cn/',            yz: '',                                    gradNote: '200 标题动态渲染，章程自报域名' },
  '郑州大学':       { grad: 'https://gs.zzu.edu.cn/',             yz: 'https://yz.zzu.edu.cn/',           gradNote: '200 标题=郑州大学研究生院', yzNote: '200 标题=郑州大学研究生招生网' },
  '电子科技大学':   { grad: '',                                    yz: 'https://yz.uestc.edu.cn/',          yzNote: '200 标题=电子科技大学研究生招生网' },
  '东南大学':       { grad: 'https://seugs.seu.edu.cn/',           yz: 'https://yzb.seu.edu.cn/',          gradNote: '200 标题=研究生院', yzNote: '200 标题=研究生招生网' },
  '哈尔滨工业大学': { grad: '',                                    yz: 'https://yzb.hit.edu.cn/',           yzNote: '200 标题=哈尔滨工业大学-研究生招生网' },
  '兰州大学':       { grad: '',                                    yz: 'https://yz.lzu.edu.cn/',            yzNote: '200 标题=兰州大学研究生招生信息网' },
  '西南财经大学':   { grad: 'https://graduate.swufe.edu.cn/',    yz: 'https://yz.swufe.edu.cn/',          gradNote: '200 标题=研究生院', yzNote: '200 标题=研究生招生网' },
  // —— 本轮（2026-12-29）新增脚本访问核验 ——
  '中国农业大学':   { grad: 'https://gradsch1.cau.edu.cn/',      yz: 'https://yz.cau.edu.cn/',            gradNote: '200 标题=中国农业大学研究生院', yzNote: '200 标题=中国农业大学研究生院 招生' },
  '对外经济贸易大学': { grad: 'https://gs.uibe.edu.cn/',         yz: '',                                    gradNote: '200 标题动态渲染，公告自报域名' },
  '中国传媒大学':   { grad: '',                                    yz: 'https://yz.cuc.edu.cn/',            yzNote: '200 研究生招生网，章程自报域名' },
  '中国矿业大学':   { grad: 'https://gs.cumt.edu.cn/',           yz: 'https://yz.cumt.edu.cn/',           gradNote: '200 标题=中国矿业大学研究生院', yzNote: '200 标题=中国矿业大学研究生招生网' },
  '云南大学':       { grad: 'http://www.grs.ynu.edu.cn/',        yz: '',                                    gradNote: '200 标题=云南大学研究生院' },
  '华侨大学':       { grad: 'https://grs.hqu.edu.cn/',           yz: 'http://yjszs.hqu.edu.cn/',          gradNote: '200 标题=华侨大学研究生院', yzNote: '200 标题动态渲染，章程自报域名' },
  '南京理工大学':   { grad: '',                                    yz: 'https://gs.njust.edu.cn/zsw/',       yzNote: '200 研究生招生网（研究生院兼研招）' },
  '宁夏大学':       { grad: 'https://graduate.nxu.edu.cn/',       yz: '',                                    gradNote: '200 标题=宁夏大学研究生院' },
  '长安大学':       { grad: '',                                    yz: 'https://yzb.chd.edu.cn/',            yzNote: '200 研究生招生网' },
  '集美大学':       { grad: 'https://yjs.jmu.edu.cn/',           yz: 'https://zsb.jmu.edu.cn/yjszs.htm',  gradNote: '200 标题动态渲染，自报域名', yzNote: '200 标题=研究生招生-集美大学招生办公室' },
  '青海大学':       { grad: 'https://yjs.qhu.edu.cn/',           yz: '',                                    gradNote: '200 标题=青海大学研究生院' },
  '河南大学':       { grad: 'https://grs.henu.edu.cn/',          yz: '',                                    gradNote: '200 标题=河南大学-研究生院' },
  '东北林业大学':   { grad: '',                                    yz: 'https://yz.nefu.edu.cn/',           yzNote: '200 标题=东林研究生招生信息网' },
  '东北财经大学':   { grad: 'https://graduate.dufe.edu.cn/',     yz: '',                                    gradNote: '200 标题=研究生院网站' },
  '浙江理工大学':   { grad: 'https://gradschool.zstu.edu.cn/',   yz: 'https://gradadmission.zstu.edu.cn/', gradNote: '200 标题=浙江理工大研究生院部门', yzNote: '200 标题动态渲染，自报域名' },
  '河南理工大学':   { grad: 'https://adge.hpu.edu.cn/',          yz: '',                                    gradNote: '200 标题=河南理工大学研究生院-研究生工作部' },
  '成都信息工程大学': { grad: 'https://gs.cuit.edu.cn/',          yz: '',                                    gradNote: '200 标题=研究生院（学科建设办公室）' },
  '辽宁科技大学':   { grad: '',                                    yz: 'https://www.ustl.edu.cn/yjszsw/',    yzNote: '200 标题动态渲染，章程自报域名' },
};

// 域名来自章程自报但脚本访问被 WAF 412 拦截，待浏览器复核，不计入已核验
const wafPending = {
  '北京邮电大学': { grad: 'https://grs.bupt.edu.cn/', yz: 'https://yzb.bupt.edu.cn/', website: 'https://www.bupt.edu.cn/', note: 'WAF 412 拦截，浏览器待复核' },
  '四川大学':     { grad: 'https://gs.scu.edu.cn/', note: 'WAF 412 拦截，浏览器待复核' },
  '重庆大学':     { grad: 'https://graduate.cqu.edu.cn/', note: 'WAF 412 拦截，浏览器待复核' },
};

const esc = (s) => `"${String(s || '').replace(/"/g, '""')}"`;
const rows = [];
rows.push(['name', 'region', 'chsi_url', 'website', 'grad_site', 'yz_site', 'website_status', 'grad_status', 'yz_status', 'verified_at', 'note'].map(esc).join(','));

let vGrad = 0, vYz = 0, pending = 0;
for (const s of raw) {
  const v = verified[s.name];
  const w = wafPending[s.name];
  let website = '', grad = '', yz = '', wStatus = '待核验', gStatus = '待核验', yStatus = '待核验', note = '';
  if (v) {
    grad = v.grad || ''; yz = v.yz || '';
    if (grad) { gStatus = '已核验'; vGrad++; }
    if (yz) { yStatus = '已核验'; vYz++; }
    note = [v.gradNote, v.yzNote].filter(Boolean).join('；');
  } else {
    note = '未检索到可核验官方入口，待人工核验；禁止猜测域名';
  }
  // WAF 412 站点：章程自报域名，脚本未打开，标待核验(WAF)，不计入已核验
  if (w) {
    website = w.website || website;
    if (!grad && w.grad) { grad = w.grad; gStatus = '待核验(WAF)'; pending++; }
    if (!yz && w.yz) { yz = w.yz; yStatus = '待核验(WAF)'; pending++; }
    if (website) wStatus = '待核验(WAF)';
    note = note ? note + '；' + w.note : w.note;
  }
  rows.push([s.name, s.region, s.url, website, grad, yz, wStatus, gStatus, yStatus, '2026-12-28', note].map(esc).join(','));
}

const out = path.join(ROOT, 'backup_20261228_final', '院校入口核验清单_20261228.csv');
fs.writeFileSync(out, rows.join('\r\n'), 'utf8');
console.log('总行数(含表头):', rows.length);
console.log('已核验研究生院入口:', vGrad, ' 已核验研招网入口:', vYz, ' WAF待核验:', pending);
console.log('输出:', out);
