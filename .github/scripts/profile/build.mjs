// 按北京时间（UTC+8）重绘 GitHub 主页 SVG：像素 RPG 冒险面板（深浅双主题 + 昼夜场景自动切换）。
// 零外部依赖，从仓库根目录运行：node .github/scripts/profile/build.mjs
// 支持通过环境变量 PROFILE_DATE=YYYY-MM-DD、PROFILE_TIME=HH:MM 覆盖时间用于本地预览。
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('./builds.json', import.meta.url), 'utf8'));
const tzOffsetHours = cfg.timezoneOffsetHours ?? 8;
const localNow = new Date(Date.now() + tzOffsetHours * 3600e3);
const today = process.env.PROFILE_DATE || localNow.toISOString().slice(0, 10);
const [hh, mm] = (process.env.PROFILE_TIME || localNow.toISOString().slice(11, 16)).split(':').map(Number);
const hour = hh + mm / 60;

// ---------- 仓库数据拉取与筛选 ----------

/** 构造 GitHub API 请求头 */
function apiHeaders() {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'xxcool-profile-builder' };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return headers;
}

/** 分页拉取指定用户公开原创仓库（排除 fork 与私有仓库） */
async function fetchRepos(user) {
  const headers = apiHeaders();
  const repos = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://api.github.com/users/${user}/repos?type=owner&per_page=100&page=${page}`, { headers });
    if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
    const batch = await res.json();
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  return repos.filter(r => !r.fork && !r.private);
}

/** 拉取单个指定仓库详情（用于展示跨组织仓库，如 juejin-sync/juejin-sync） */
async function fetchRepo(fullName) {
  const res = await fetch(`https://api.github.com/repos/${fullName}`, { headers: apiHeaders() });
  if (!res.ok) throw new Error(`GitHub API ${res.status} (${fullName}): ${await res.text()}`);
  return res.json();
}

const repos = await fetchRepos(cfg.user);
const repoByFullName = new Map(repos.map(r => [r.full_name.toLowerCase(), r]));
const buildTopics = new Set(cfg.buildTopics || ['threejs', 'webgl', 'blender']);

// 最近发布：匹配核心技术主题并按创建时间倒序取最新一个
const latest = repos
  .filter(r => !r.archived && r.topics?.some(t => buildTopics.has(t)))
  .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))[0];

// 精选展示列表：优先使用 builds.json 中指定的 projects（支持跨组织仓库），否则回退到 Star 榜前 N
const projectSpecs = Array.isArray(cfg.projects) && cfg.projects.length
  ? cfg.projects.map(item => (typeof item === 'string' ? { repo: item, tag: '' } : item))
  : null;

const top = projectSpecs
  ? await Promise.all(
      projectSpecs.map(async ({ repo: spec, tag }) => {
        const key = spec.includes('/') ? spec.toLowerCase() : `${cfg.user}/${spec}`.toLowerCase();
        const repo = repoByFullName.get(key) || (await fetchRepo(spec.includes('/') ? spec : `${cfg.user}/${spec}`));
        repoByFullName.set(repo.full_name.toLowerCase(), repo);
        const ownerPrefix = `${cfg.user.toLowerCase()}/`;
        const displayName = repo.full_name.toLowerCase().startsWith(ownerPrefix) ? repo.name : repo.full_name;
        return { ...repo, displayName, tag: tag || repo.language || 'Project' };
      })
    )
  : repos
      .filter(r => !r.archived && r.name !== cfg.user && r.name !== '.github')
      .sort((a, b) => b.stargazers_count - a.stargazers_count || (b.pushed_at || '').localeCompare(a.pushed_at || ''))
      .slice(0, cfg.top || 4)
      .map(r => ({ ...r, displayName: r.name, tag: r.language || 'Project' }));

// 去重统计名下及展示列表中的公开 Star 总数
const totalStars = [...repoByFullName.values()].reduce((sum, r) => sum + (r.stargazers_count || 0), 0);

// ---------- 工具与像素画像数据 ----------

const avatarData = JSON.parse(readFileSync(new URL('./avatar-pixels.json', import.meta.url), 'utf8'));
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const padL = (s, n) => ' '.repeat(Math.max(0, n - s.length)) + s;

/** 将像素 RGB 转换为适配深浅主题的十六进制颜色 */
function pixelHex(r, g, b, isDark) {
  const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
  const adj = v => (isDark ? clamp(v * 0.92 + 18) : clamp(v));
  return '#' + [adj(r), adj(g), adj(b)].map(v => v.toString(16).padStart(2, '0')).join('');
}

/** 计算仓库创建日期距今的相对英文描述 */
function ago(iso) {
  const days = Math.round((Date.parse(today) - Date.parse(iso.slice(0, 10))) / 864e5);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

// ---------- 像素 RPG 冒险面板 SVG 生成 ----------

const FONT = `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace`;

const RPG_THEMES = {
  dark: {
    bg: '#0b101b',
    outerStroke: '#475569',
    innerStroke: '#1e293b',
    panel: '#101726',
    panelBorder: '#3b4d6b',
    headerBg: '#131c2e',
    rowBg: '#131b2b',
    rowBorder: '#2d3b55',
    questBg: '#152033',
    divider: '#243146',
    barEmpty: '#1d2738',
    fg: '#f8fafc',
    muted: '#94a3b8',
    gold: '#facc15',
    green: '#7ee787',
    cyan: '#38bdf8',
    sky: '#7dd3fc',
    purple: '#c084fc',
    accent: '#ffa657',
  },
  light: {
    bg: '#f4f6fb',
    outerStroke: '#94a3b8',
    innerStroke: '#cbd5e1',
    panel: '#ffffff',
    panelBorder: '#94a3b8',
    headerBg: '#e8eef7',
    rowBg: '#f8fafc',
    rowBorder: '#cbd5e1',
    questBg: '#eef2ff',
    divider: '#cbd5e1',
    barEmpty: '#e2e8f0',
    fg: '#0f172a',
    muted: '#475569',
    gold: '#b45309',
    green: '#15803d',
    cyan: '#0284c7',
    sky: '#0369a1',
    purple: '#7c3aed',
    accent: '#c2410c',
  },
};

// 小时区间 -> 昼夜氛围标识（北京时间 UTC+8）
const moodAt = h => (h >= 5 && h < 7 ? 'DAWN' : h >= 7 && h < 16 ? 'DAY' : h >= 16 && h < 18 ? 'GOLDEN' : h >= 18 && h < 19.5 ? 'DUSK' : 'NIGHT');

const SKY_BACKDROPS = {
  dark: {
    DAWN:   { top: '#1e294a', bot: '#5b4363', orb: '#ffd9a8' },
    DAY:    { top: '#17355e', bot: '#29578c', orb: '#fde68a' },
    GOLDEN: { top: '#243554', bot: '#7a4b47', orb: '#ffd79a' },
    DUSK:   { top: '#181433', bot: '#562952', orb: '#ff9e64' },
    NIGHT:  { top: '#090e1c', bot: '#121d38', orb: '#e2e8f0' },
  },
  light: {
    DAWN:   { top: '#fde6d2', bot: '#fff5eb', orb: '#f59e0b' },
    DAY:    { top: '#dbeafe', bot: '#f1f5f9', orb: '#eab308' },
    GOLDEN: { top: '#fef0c7', bot: '#fffbeb', orb: '#ea580c' },
    DUSK:   { top: '#e9d5ff', bot: '#fce7f3', orb: '#db2777' },
    NIGHT:  { top: '#1e293b', bot: '#334155', orb: '#f8fafc' },
  },
};

/** 渲染人物肖像框右上角空闲天区的 8-bit 像素日/月/星背景 */
function renderPortraitBackdrop(theme, mood) {
  const pal = SKY_BACKDROPS[theme][mood];
  const uid = `sky-${theme}`;
  let extras = '';
  // 右上角（x=196..278, y=82..136）位于车身顶部上方留白区，完全不遮挡人物与车体
  if (mood === 'NIGHT' || mood === 'DUSK') {
    const stars = [[188, 92], [206, 86], [228, 98], [268, 90], [276, 114], [218, 122]];
    extras += stars.map(([sx, sy], i) => {
      const dur = (2.2 + (i % 3) * 0.7).toFixed(1);
      return `<rect x="${sx}" y="${sy}" width="2.5" height="2.5" fill="#ffffff" opacity="0.8"><animate attributeName="opacity" values="0.85;0.2;0.85" dur="${dur}s" begin="-${(i * 0.4).toFixed(1)}s" repeatCount="indefinite"/></rect>`;
    }).join('');
    // 8-bit 像素弯月
    extras += `<g fill="${pal.orb}">
      <rect x="242" y="92" width="12" height="3"/><rect x="239" y="95" width="6" height="9"/>
      <rect x="242" y="104" width="12" height="3"/><rect x="245" y="95" width="4" height="3"/><rect x="245" y="101" width="4" height="3"/>
    </g>`;
  } else {
    // 8-bit 像素太阳 + 缓慢飘过的像素云朵
    extras += `<g fill="${pal.orb}">
      <rect x="244" y="92" width="12" height="12"/>
      <rect x="241" y="95" width="18" height="6"/>
      <rect x="247" y="89" width="6" height="18"/>
    </g>`;
    const cloudCol = theme === 'light' && mood === 'DAY' ? '#ffffff' : '#cbd5e1';
    extras += `<g fill="${cloudCol}" opacity="0.38">
      <animateTransform attributeName="transform" type="translate" values="-8 0;8 0;-8 0" dur="14s" repeatCount="indefinite"/>
      <rect x="192" y="110" width="24" height="5"/><rect x="197" y="106" width="13" height="4"/>
    </g>`;
  }

  return `<defs><linearGradient id="${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.top}"/><stop offset="1" stop-color="${pal.bot}"/></linearGradient></defs>
  <rect x="26" y="78" width="264" height="166" fill="url(#${uid})"/>
  ${extras}`;
}

/** 渲染像素 RPG 冒险面板 SVG（支持 dark / light 双主题） */
function questSvg(theme) {
  const c = RPG_THEMES[theme];
  const isDark = theme === 'dark';
  const mood = moodAt(hour);
  const W = 860, H = 374;

  // 左侧像素肖像（264x166 内居中偏下站位）
  const PIXEL = 2.32;
  const artW = avatarData.cols * PIXEL;
  const artH = avatarData.rows * PIXEL;
  const ax = 26 + (264 - artW) / 2;
  const ay = 78 + (166 - artH) + 2;
  const avatarRects = avatarData.data.map((runs, i) => {
    if (!runs.length) return '';
    const y = (ay + i * PIXEL).toFixed(1);
    const ph = (PIXEL + 0.4).toFixed(1);
    return runs.map(([sx, len, r, g, b]) =>
      `<rect x="${(ax + sx * PIXEL).toFixed(1)}" y="${y}" width="${(len * PIXEL + 0.4).toFixed(1)}" height="${ph}" fill="${pixelHex(r, g, b, isDark)}"/>`
    ).join('');
  }).join('');

  // 技能等级像素格条（12 格）
  const skills = Array.isArray(cfg.skills) ? cfg.skills : [
    { label: 'FRONTEND', level: 11, color: 'green' },
    { label: 'THREE/3D', level: 11, color: 'cyan' },
    { label: 'AI AGENT', level: 10, color: 'purple' },
  ];
  let statBars = '';
  skills.slice(0, 3).forEach((sk, i) => {
    const y = 272 + i * 24;
    const fillCol = c[sk.color] || c.green;
    const filled = Math.max(0, Math.min(12, sk.level));
    let blocks = '';
    for (let b = 0; b < 12; b++) {
      blocks += `<rect x="${128 + b * 11.5}" y="${y - 9.5}" width="8.5" height="10" fill="${b < filled ? fillCol : c.barEmpty}"/>`;
    }
    statBars += `<text x="40" y="${y}" fill="${c.muted}" font-family="${FONT}" font-size="11">${esc(sk.label)}</text>${blocks}`;
  });

  // 右侧装备项目列表（4 Pinned Projects）
  let questRows = '';
  top.slice(0, 4).forEach((r, i) => {
    const y = 113 + i * 40;
    const badge = `[★${padL(String(r.stargazers_count), 2)}]`;
    const name = clip(r.displayName, 25);
    const tag = clip(r.tag || '', 20);
    questRows += `<rect x="316" y="${y}" width="508" height="31" fill="${c.rowBg}" stroke="${c.rowBorder}" stroke-width="1.5"/>
      <text x="330" y="${y + 20}" fill="${c.gold}" font-family="${FONT}" font-size="12" font-weight="700" xml:space="preserve">${esc(badge)}</text>
      <text x="388" y="${y + 20}" fill="${c.fg}" font-family="${FONT}" font-size="12.5">${esc(name)}</text>
      <text x="810" y="${y + 20}" fill="${c.sky}" font-family="${FONT}" font-size="11" text-anchor="end">${esc(tag)}</text>`;
  });

  const timeLabel = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const locUpper = (cfg.location || 'WUHAN').toUpperCase();
  const latestText = latest
    ? `NEW QUEST UNLOCKED: ${clip(latest.name, 20)} (${ago(latest.created_at)})`
    : 'ACTIVE QUEST: 3D DIGITAL TWIN & AI TOOLS';
  const showcaseUrl = cfg.showcaseUrl || 'smart-warehouse-wine.vercel.app';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Xxcool Pixel RPG Quest Card: ${locUpper} ${timeLabel} UTC+${tzOffsetHours}">
  <rect width="${W}" height="${H}" rx="10" fill="${c.bg}" stroke="${c.outerStroke}" stroke-width="2"/>
  <rect x="6" y="6" width="${W - 12}" height="${H - 12}" rx="6" fill="none" stroke="${c.innerStroke}" stroke-width="2"/>

  <!-- Top Quest Header -->
  <rect x="24" y="20" width="812" height="44" fill="${c.headerBg}" stroke="${c.panelBorder}" stroke-width="2"/>
  <text x="40" y="47" fill="${c.gold}" font-family="${FONT}" font-size="15" font-weight="700"><tspan><animate attributeName="opacity" values="1;0.25;1" dur="1.4s" repeatCount="indefinite"/>▶</tspan> PLAYER: ${esc(cfg.user.toUpperCase())}</text>
  <text x="234" y="47" fill="${c.green}" font-family="${FONT}" font-size="12.5">CLASS: 3D &amp; AI BUILDER</text>
  <text x="820" y="47" fill="${c.sky}" font-family="${FONT}" font-size="12" text-anchor="end">MAP: ${esc(locUpper)} · ${timeLabel} UTC+${tzOffsetHours} [${mood}]</text>

  <!-- Left Character Frame -->
  <rect x="24" y="76" width="268" height="274" fill="${c.panel}" stroke="${c.panelBorder}" stroke-width="2"/>
  ${renderPortraitBackdrop(theme, mood)}
  <g shape-rendering="crispEdges">${avatarRects}</g>
  <line x1="36" y1="248" x2="280" y2="248" stroke="${c.divider}" stroke-width="1.5"/>
  ${statBars}

  <!-- Right Quest Board -->
  <rect x="304" y="76" width="532" height="274" fill="${c.panel}" stroke="${c.panelBorder}" stroke-width="2"/>
  <text x="320" y="100" fill="${c.cyan}" font-family="${FONT}" font-size="12" font-weight="700" letter-spacing="1">◆ EQUIPPED PROJECTS (${top.length} PINNED)</text>
  <text x="822" y="100" fill="${c.gold}" font-family="${FONT}" font-size="12" font-weight="700" text-anchor="end">TOTAL GOLD: ${totalStars} ★</text>
  ${questRows}

  <!-- Bottom Latest Quest & Portal -->
  <rect x="316" y="282" width="508" height="52" fill="${c.questBg}" stroke="${c.rowBorder}" stroke-width="1.5"/>
  <text x="330" y="304" fill="${c.accent}" font-family="${FONT}" font-size="11.5" font-weight="600"><tspan>⚡</tspan> ${esc(latestText)}</text>
  <text x="330" y="323" fill="${c.muted}" font-family="${FONT}" font-size="11">▶ PORTAL: ${esc(showcaseUrl)}  |  BLOG: juejin.cn</text>
</svg>
`;
}

// ---------- 输出 SVG 文件并清理旧样式残留 ----------

mkdirSync('assets', { recursive: true });
for (const oldFile of ['assets/horizon.svg', 'assets/terminal-dark.svg', 'assets/terminal-light.svg']) {
  if (existsSync(oldFile)) rmSync(oldFile);
}
writeFileSync('assets/quest-dark.svg', questSvg('dark'));
writeFileSync('assets/quest-light.svg', questSvg('light'));

console.log(`[profile] ${today} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} (UTC+${tzOffsetHours}) [${moodAt(hour)}] · projects: ${top.map(r => r.displayName).join(', ')} · gold: ${totalStars} · latest: ${latest?.name ?? 'none'}`);
