// 纯函数本地单测：复刻 collect-school-notices/index.ts 中的分类 / 年份 / 日期 / 指纹 / 噪声过滤逻辑
// 运行：node test-school-notices-pure.mjs
// 说明：无 Deno 运行时，仅对可纯函数化的部分做本地断言；不连接云端、不写入任何数据。

function cleanCell(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function classify(title) {
  const t = String(title || '');
  if (/简章|招生章程|招生办法/.test(t)) return '招生简章';
  if (/目录|招生专业|专业学位|招生专业目录/.test(t)) return '专业目录';
  if (/大纲|参考书目|考试大纲/.test(t)) return '考试大纲';
  if (/复试|分数线|复试细则|复试录取/.test(t)) return '复试';
  if (/调剂/.test(t)) return '调剂';
  if (/拟录取|录取名单|公示名单/.test(t)) return '拟录取';
  return '其他';
}

function inferYear(title) {
  const t = String(title || '');
  const near = /招生|硕士|研究生|简章|目录|统考|复试|调剂/.test(t);
  const m = t.match(/20\d{2}/);
  return m && near ? m[0] : '';
}

function parseDate(text) {
  const m = String(text || '').match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

function hashId(...parts) {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381;
  for (let i = 0; i < data.length; i++) h = ((h << 5) + h + data[i]) & 0x7fffffff;
  return h.toString(16).padStart(8, '0') + parts.length.toString(16);
}

function contentHash(...parts) {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381, h2 = 52711;
  for (let i = 0; i < data.length; i++) {
    h = ((h << 5) + h + data[i]) & 0x7fffffff;
    h2 = ((h2 << 6) + h2 + data[i]) & 0x7fffffff;
  }
  return h.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

const NAV_RE = /^(首页|更多|登录|注册|登录注册|English|中文版|繁体中文|上一页|下一页|末页|网站地图|联系我们|收藏本站|设为首页|加入收藏|版权所有|关于本站|搜索|机构设置|院系设置|师资队伍|科研团队|校园生活|校友总会|联系学院|联系招办|导师风采|专家风采|国际交流|奖助学金|平台和项目|信息公开|历年信息|报录比|博士招生|港澳台|招生单位|网站首页|学校简介|学院简介|通知公告)$/;
const NOTICE_WORD_RE = /简章|招生章程|招生办法|目录|专业学位|大纲|参考书目|复试|分数线|调剂|拟录取|录取名单|公示|公告|通知|办法|招生|硕士|研究生|统考|推免|报考|成绩|名单|补录/;

const NAV_SUB_RE = /联系学院|联系招办|信息公开|导师风采|专家风采|国际交流|奖助学金|平台和项目|历年信息|报录比|博士招生|港澳台招生|院系设置|机构设置/;

// 与 parseHtml 一致的导航/菜单过滤判据
function isNavOrMenu(title) {
  if (!title || title.length < 6) return true;
  if (NAV_RE.test(title)) return true;
  if (NAV_SUB_RE.test(title)) return true;
  if (!NOTICE_WORD_RE.test(title) && title.length < 12) return true;
  return false;
}

// 博士条目：仅提博士、未提硕士 → 硕士报考语境下不单列
function isPhdOnly(title) {
  return /博士/.test(title) && !/硕士/.test(title);
}

const DUAL_SUFFIX = new Set(['edu', 'gov', 'com', 'org', 'net', 'ac', 'co']);
function registrableHost(host) {
  const p = String(host || '').toLowerCase().split('.');
  if (p.length >= 3 && DUAL_SUFFIX.has(p[p.length - 2])) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}
// 同源判定：归并到可注册主体域后相同视为同站；edu.cn 双后缀不按右起两段相同误判
function sameSite(url, base) {
  try {
    return registrableHost(new URL(url).hostname) === registrableHost(new URL(base).hostname);
  } catch { return false; }
}

// 与硕士报考无关的公共外站 / 导航门户
const EXTERNAL_HOST_RE = /(cdgdc\.edu\.cn|chsi\.com\.cn|chsi\.cn|xuexin\.cn|moa\.edu\.cn)/i;

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log('  ok  ' + label); }
  else { fail++; console.log('  FAIL ' + label + ' 实际=' + JSON.stringify(actual) + ' 期望=' + JSON.stringify(expected)); }
}

console.log('== classify ==');
eq(classify('2028年硕士研究生招生简章'), '招生简章', '简章');
eq(classify('硕士招生专业目录（0854电子信息）'), '专业目录', '目录');
eq(classify('2028年硕士研究生考试大纲及参考书目'), '考试大纲', '大纲');
eq(classify('2028年硕士研究生复试录取工作办法'), '复试', '复试');
eq(classify('2028年硕士研究生调剂信息公告'), '调剂', '调剂');
eq(classify('拟录取名单公示（第一批）'), '拟录取', '拟录取');
eq(classify('学校简介'), '其他', '其他');

console.log('== inferYear ==');
eq(inferYear('2028年硕士研究生招生简章'), '2028', '招生语境年份');
eq(inferYear('2028年复试分数线'), '2028', '复试语境年份');
eq(inferYear('校园开放日2028'), '', '非招生语境不取年份');
eq(inferYear('招生简章'), '', '无年份留空');

console.log('== parseDate ==');
eq(parseDate('2028-03-15'), '2028-03-15', '横杠日期');
eq(parseDate('2028/3/5'), '2028-03-05', '斜杠日期补零');
eq(parseDate('2028年3月8日'), '2028-03-08', '中文日期');
eq(parseDate('无日期'), null, '无日期返回 null');

console.log('== cleanCell ==');
eq(cleanCell('<p>  招生 <b>简章</b> &nbsp; </p>'), '招生 简章', '标签与空白清理');

console.log('== 指纹稳定性 ==');
eq(hashId('notice', 's1', 'http://a/b'), hashId('notice', 's1', 'http://a/b'), 'hashId 同输入稳定');
eq(contentHash('t', 'u', 'c', 's'), contentHash('t', 'u', 'c', 's'), 'contentHash 同输入稳定');
eq(contentHash('t', 'u', 'c', 's') !== contentHash('t2', 'u', 'c', 's'), true, '标题变化指纹变化');

console.log('== 导航噪声过滤 ==');
['首页', '更多', '登录', 'English', '上一页', '网站地图', '联系我们', '师资队伍', '版权所有'].forEach(n => {
  eq(NAV_RE.test(n), true, '过滤噪声: ' + n);
});
['2028年硕士招生简章', '0854电子信息招生目录', '复试办法公告'].forEach(n => {
  eq(NAV_RE.test(n), false, '保留通知: ' + n);
});

console.log('== 菜单导航过滤(语义词门槛) ==');
// 站点菜单/栏目导航：无通知语义词且短，应过滤
['联系学院 通知公告', '联系我们 联系招办', '导师风采 国际交流', '平台和项目 奖助学金', '信息公开 硕士', '博士 港澳台', '历年信息 报录比'].forEach(n => {
  eq(isNavOrMenu(n), true, '过滤菜单: ' + n);
});
// 真实招生通知：命中语义词，保留
['2028年硕士研究生招生简章', '0854电子信息招生专业目录', '复试录取工作办法公告', '关于公布2028年硕士拟录取名单的公示'].forEach(n => {
  eq(isNavOrMenu(n), false, '保留通知: ' + n);
});

console.log('== 博士条目过滤 ==');
eq(isPhdOnly('武汉大学2027年招收攻读博士学位研究生章程'), true, '博士章程过滤');
eq(isPhdOnly('各培养单位2027年普通招考选拔博士研究生实施细则'), true, '博士细则过滤');
eq(isPhdOnly('2027年硕士研究生招生简章（含博士说明）'), false, '含硕士保留');

console.log('== 同源判定 ==');
eq(sameSite('https://ga.sjtu.edu.cn/zsgl/ytmgl', 'https://yzb.sjtu.edu.cn/'), true, '同校二级域名同源');
eq(sameSite('https://yz.chsi.com.cn/kyzx/zsjz/1.html', 'https://yzb.sjtu.edu.cn/'), false, '研招网外链外站');
eq(sameSite('https://www.whu.edu.cn/index.htm', 'https://wdyz.whu.edu.cn/'), true, '本校主页同源');
// edu.cn 双后缀：不同主体不能因同属 .edu.cn 误判同站
eq(sameSite('http://www.cdgdc.edu.cn/', 'https://pgs.ruc.edu.cn/'), false, 'edu.cn 跨主体外站');
eq(sameSite('https://yzb.seu.edu.cn/zsjz/1.html', 'https://yzb.seu.edu.cn/'), true, '同校 edu.cn 子域同源');

console.log('== 公共外站黑名单 ==');
eq(EXTERNAL_HOST_RE.test('http://www.cdgdc.edu.cn/'), true, '学位中心拦截');
eq(EXTERNAL_HOST_RE.test('https://yz.chsi.com.cn/'), true, '研招网拦截');
eq(EXTERNAL_HOST_RE.test('https://yzb.seu.edu.cn/'), false, '本校研招站保留');

console.log('\n结果: pass=' + pass + ' fail=' + fail);
process.exit(fail === 0 ? 0 : 1);
