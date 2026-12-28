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

const NAV_RE = /^(首页|更多|登录|注册|登录注册|English|中文版|繁体中文|上一页|下一页|末页|网站地图|联系我们|收藏本站|设为首页|加入收藏|版权所有|关于本站|搜索|机构设置|师资队伍|科研团队|校园生活|校友总会)$/;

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

console.log('\n结果: pass=' + pass + ' fail=' + fail);
process.exit(fail === 0 ? 0 : 1);
