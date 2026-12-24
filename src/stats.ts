import { S, $, now, dayKey, moveInd, consumeStatsDirty } from './state';
import { t, num, locale, weekdays, longDate, narrowWeekday, monthDay, clockTime } from './i18n';

let statRange = 30;
let statTab = 'over';

export const setStatRange = (n: number): void => { statRange = n; };
export const getStatRange = (): number => statRange;
export const setStatTab = (v: string): void => { statTab = v; };
export const getStatTab = (): string => statTab;

const parseKey = (k: string): number => { const [y, m, d] = String(k).split('-').map(Number); return Date.UTC(y || 1970, (m || 1) - 1, d || 1); };
const durTxt = (m: number): string =>
  m >= 60
    ? `${num(Math.floor(m / 60))}${t('stats.hourUnit')}${m % 60 ? ' ' + num(m % 60) + t('stats.minuteUnit') : ''}`
    : `${num(Math.round(m))}${t('stats.minuteUnit')}`;
const dayMonth = (d: Date): string => d.toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

function streaks(): { cur: number; best: number } {
  const has = (k: string) => ((S.history || {})[k] || {}).pomos > 0;
  let cur = 0;
  const d = new Date(now());
  if (!has(dayKey(d))) d.setDate(d.getDate() - 1);
  while (has(dayKey(d))) { cur++; d.setDate(d.getDate() - 1); }
  let best = 0, run = 0, prev: string | null = null;
  Object.keys(S.history || {}).sort().forEach((k) => {
    if (!has(k)) { run = 0; prev = null; return; }
    run = (prev && parseKey(k) - parseKey(prev) === 864e5) ? run + 1 : 1;
    prev = k; best = Math.max(best, run);
  });
  return { cur, best };
}

export function renderStats(): void {
  if (!$('m-stats').classList.contains('open') || !consumeStatsDirty()) return;
  build();
}

const dayRows = (n: number) => {
  const rows: { d: Date; pomos: number; min: number; today: boolean }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now()); d.setDate(d.getDate() - i); d.setHours(0, 0, 0, 0);
    const h = (S.history || {})[dayKey(d)] || { pomos: 0, minutes: 0 };
    rows.push({ d, pomos: h.pomos || 0, min: h.minutes || 0, today: i === 0 });
  }
  return rows;
};

function build(): void {
  const adv = S.settings.statsMode === 'adv';
  document.querySelector('#m-stats .sheet')!.classList.toggle('narrow', !adv);
  $('v-simple').hidden = adv;
  $('v-adv').hidden = !adv;
  if (adv) { buildAdv(); moveInd($('statRange')); }
  else buildSimple();
  moveInd($('statMode'));
}

function buildSimple(): void {
  const th = (S.history || {})[dayKey()] || { pomos: 0, minutes: 0 };
  $('sToday').textContent = num(th.pomos || 0);
  $('sMin').textContent = num(th.minutes || 0);
  $('sTotal').textContent = num(Object.keys(S.history || {}).reduce((a, k) => a + ((S.history[k] || {}).pomos || 0), 0));
  const rows = dayRows(7);
  const max = Math.max(1, ...rows.map((x) => x.pomos));
  $('chart7').innerHTML = rows.map((x) => {
    const tip = `${longDate(x.d)} · ${num(x.pomos)} ${t('stats.kpi.pomos')} · ${num(x.min)} ${t('stats.todayMin')}`;
    const h = x.pomos ? Math.max(8, (x.pomos / max) * 74) : 3;
    return `<div class="col${x.today ? ' today' : ''}" data-tip="${tip}"><span class="v">${x.pomos ? num(x.pomos) : ''}</span><div class="b" style="height:${h}%"></div><span class="d">${narrowWeekday(x.d)}</span></div>`;
  }).join('');
  const st = streaks();
  $('sStreak').textContent = t('stats.streakDays', { n: num(st.cur) });
}

function barsHTML(rows: { d: Date; pomos: number; min: number; today: boolean }[], max: number, goal: number): string {
  return rows.map((x) => {
    const tip = `${longDate(x.d)} · ${num(x.pomos)} ${t('stats.kpi.pomos')} · ${num(x.min)} ${t('stats.todayMin')}`;
    return `<div class="col${x.today ? ' today' : ''}${x.pomos ? '' : ' z'}" data-tip="${tip}"><div class="b" style="height:${x.pomos ? Math.max(5, (x.pomos / max) * 100) : 0}%"></div></div>`;
  }).join('') + (goal ? `<div class="gl" style="bottom:${Math.min(98, (goal / max) * 100)}%"><span>${t('stats.goalLabel', { n: num(goal) })}</span></div>` : '');
}

function buildAdv(): void {
  const todayK = dayKey();
  const histKeys = Object.keys(S.history || {}).sort();
  const totalPomos = histKeys.reduce((a, k) => a + ((S.history[k] || {}).pomos || 0), 0);
  const goal = S.settings.dailyGoal || 0;
  $('noStats').classList.toggle('show', totalPomos === 0);

  // ---------- range ----------
  let n = statRange;
  if (!n) {
    n = histKeys.length ? Math.round((parseKey(todayK) - parseKey(histKeys[0])) / 864e5) + 1 : 7;
    n = Math.max(7, Math.min(365, n));
  }
  const days: Date[] = [];
  for (let i = n - 1; i >= 0; i--) { const d = new Date(now()); d.setDate(d.getDate() - i); days.push(d); }
  const firstDay = days[0]; firstDay.setHours(0, 0, 0, 0);
  const startTs = firstDay.getTime();
  const prevDay = new Date(startTs); prevDay.setDate(prevDay.getDate() - n);
  const kStart = parseKey(dayKey(startTs)), kPrev = parseKey(dayKey(prevDay.getTime()));

  const perDay = days.map((d, i) => {
    const h = (S.history || {})[dayKey(d)] || { pomos: 0, minutes: 0 };
    return { d, pomos: h.pomos || 0, min: h.minutes || 0, today: i === days.length - 1 };
  });
  const pomos = perDay.reduce((a, x) => a + x.pomos, 0);
  const minutes = perDay.reduce((a, x) => a + x.min, 0);
  const activeDays = perDay.filter((x) => x.pomos > 0).length;
  let prevPomos = 0;
  histKeys.forEach((k) => { const tt = parseKey(k); if (tt >= kPrev && tt < kStart) prevPomos += (S.history[k].pomos || 0); });
  const sess = (S.sessions || []).filter((s) => s && s.ts >= startTs);

  // ---------- comparison chip ----------
  const cmp = $('statCmp');
  if (!prevPomos) { cmp.className = 'cmp flat'; cmp.textContent = pomos ? t('stats.fresh') : ''; }
  else {
    const pc = Math.round(((pomos - prevPomos) / prevPomos) * 100);
    cmp.className = 'cmp ' + (pc > 0 ? 'up' : pc < 0 ? 'down' : 'flat');
    cmp.textContent = (pc > 0 ? '▲ ' : pc < 0 ? '▼ ' : '= ') + num(Math.abs(pc)) + '% ' + t('stats.vsPrev');
  }

  // ---------- KPI cards ----------
  const best = perDay.reduce((a, x) => (x.pomos > (a ? a.pomos : -1) ? x : a), null as null | typeof perDay[number]);
  const st = streaks();
  const doneTasks = (S.tasks || []).filter((x) => x.done).length;
  const kpi = [
    { v: num(pomos), l: t('stats.kpi.pomos'), c: 'var(--work)', s: t('stats.kpi.inDays', { n: num(n) }) },
    { v: durTxt(minutes), l: t('stats.kpi.focus'), c: 'var(--short)', s: t('stats.kpi.minPerActive', { n: num(Math.round(minutes / Math.max(1, activeDays))) }) },
    { v: num(Math.round((pomos / n) * 10) / 10).replace('.', '٫'), l: t('stats.kpi.avg'), c: 'var(--long)', s: t('stats.kpi.activeDays', { n: num(activeDays) }) },
    { v: best && best.pomos ? num(best.pomos) : '—', l: t('stats.kpi.best'), c: 'var(--work)', s: best && best.pomos ? dayMonth(best.d) : '' },
    { v: num(st.cur), l: t('stats.kpi.streak'), c: 'var(--short)', s: t('stats.kpi.record', { n: num(st.best) }) },
    { v: num(doneTasks), l: t('stats.kpi.doneTasks'), c: 'var(--long)', s: t('stats.kpi.leftTasks', { n: num((S.tasks || []).filter((x) => !x.done).length) }) },
  ];
  $('statKpis').innerHTML = kpi.map((k) =>
    `<div class="kpi" style="--c:${k.c}"><b>${k.v}</b><small>${k.l}</small>${k.s ? `<span class="sub">${k.s}</span>` : ''}</div>`).join('');

  // ---------- daily chart ----------
  const max = Math.max(1, ...perDay.map((x) => x.pomos), goal);
  $('chart').innerHTML = barsHTML(perDay, max, goal);
  const ai = [0, Math.floor((perDay.length - 1) / 2), perDay.length - 1];
  $('chartAxis').innerHTML = ai.map((i) =>
    `<span>${i === ai[ai.length - 1] ? t('stats.today') : monthDay(perDay[i].d)}</span>`).join('');
  $('chartSum').textContent = t('stats.pomosDays', { p: num(pomos), d: num(activeDays) });

  // ---------- focus hours ----------
  if (sess.length) {
    const byHour = new Array(24).fill(0);
    sess.forEach((s) => { byHour[new Date(s.ts).getHours()] += s.min || 0; });
    const maxH = Math.max(1, ...byHour);
    const peak = byHour.indexOf(Math.max(...byHour));
    $('hours').innerHTML = byHour.map((v, i) =>
      `<div class="h${v ? (i === peak ? ' on' : '') : ' z'}" style="height:${v ? Math.max(8, (v / maxH) * 100) : 3}%" title="${t('stats.hourRange', { a: num(i), b: num(i + 1), n: num(v) })}"></div>`).join('');
    $('peakHour').textContent = byHour[peak] ? t('stats.peak', { a: num(peak), b: num(peak + 1) }) : '';
  } else {
    $('hours').innerHTML = `<div class="muted" style="font-size:13px;padding:24px 0;text-align:center;width:100%">${t('stats.hoursEmpty')}</div>`;
    $('peakHour').textContent = '';
  }

  // ---------- weekdays ----------
  const WD = weekdays();
  const wdMin = new Array(7).fill(0);
  if (sess.length) sess.forEach((s) => { wdMin[(new Date(s.ts).getDay() + 1) % 7] += s.min || 0; });
  else perDay.forEach((x) => { wdMin[(x.d.getDay() + 1) % 7] += x.min; });
  const maxW = Math.max(1, ...wdMin);
  const bestW = wdMin.indexOf(Math.max(...wdMin));
  $('weekdays').innerHTML = WD.map((w, i) =>
    `<div class="r${wdMin[i] && i === bestW ? ' best' : ''}"><span>${w}</span><div class="bar"><i style="width:${(wdMin[i] / maxW) * 100}%"></i></div><b>${wdMin[i] ? num(Math.round(wdMin[i])) : '—'}</b></div>`).join('');

  // ---------- 12 week heatmap ----------
  const wIdx = (new Date(now()).getDay() + 1) % 7;
  const hStart = new Date(now()); hStart.setDate(hStart.getDate() - wIdx - 11 * 7);
  let cols = '';
  for (let w = 0; w < 12; w++) {
    let cells = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(hStart); d.setDate(hStart.getDate() + w * 7 + i);
      const k = dayKey(d.getTime());
      const p = ((S.history || {})[k] || {}).pomos || 0;
      const future = parseKey(k) > parseKey(todayK);
      const r = goal ? p / goal : p / 4;
      const lvl = p === 0 ? 0 : r >= 1.25 ? 4 : r >= 0.75 ? 3 : r >= 0.4 ? 2 : 1;
      cells += `<div class="c${future ? ' fut' : ''}" data-l="${lvl}" title="${longDate(d)} · ${num(p)} ${t('stats.kpi.pomos')}"></div>`;
    }
    cols += `<div class="wk">${cells}</div>`;
  }
  $('heat').innerHTML = `<div class="wkl">${WD.map((w) => `<span>${w[0]}</span>`).join('')}</div>${cols}`;
  $('heatSum').textContent = goal ? t('stats.goalEach', { n: num(goal) }) : '';

  // ---------- top tasks ----------
  const agg = new Map<string, { n: number; min: number; text: string | null }>();
  if (sess.length) {
    sess.forEach((s) => {
      const key = s.task || s.text || t('stats.unnamed');
      const cur = agg.get(key) || { n: 0, min: 0, text: s.text };
      cur.n++; cur.min += s.min || 0; agg.set(key, cur);
    });
  } else {
    (S.tasks || []).forEach((tk) => { if (tk.pomos) agg.set(tk.id, { n: tk.pomos, min: tk.pomos * (S.settings.work || 25), text: tk.text }); });
  }
  const top = [...agg.values()].sort((a, b) => b.n - a.n).slice(0, 5);
  $('topSum').textContent = top.length ? t('stats.topN', { n: num(top.length) }) : '';
  if (top.length) {
    const maxT = top[0].n;
    $('topTasks').innerHTML = top.map((x) =>
      `<div class="r"><div class="l"><span>${(x.text || t('stats.deleted')).replace(/</g, '&lt;')}</span><b>${num(x.n)} 🍅</b></div><div class="bar"><i style="width:${(x.n / maxT) * 100}%"></i></div></div>`).join('');
  } else {
    $('topTasks').innerHTML = `<div class="muted" style="font-size:13px">${t('stats.topEmpty')}</div>`;
  }

  // ---------- sessions log ----------
  const allSess = (S.sessions || []).filter((s) => s && s.ts).slice().sort((a, b) => b.ts - a.ts);
  $('logSum').textContent = allSess.length ? t('stats.logN', { n: num(allSess.length) }) : '';
  if (allSess.length) {
    let html = '', lastDay = '';
    for (const s of allSess) {
      const sd = new Date(s.ts), dk = dayKey(s.ts);
      if (dk !== lastDay) { lastDay = dk; html += `<div class="logday">${longDate(sd)}</div>`; }
      const en = clockTime(s.ts);
      const st = clockTime(s.ts - (s.min || 0) * 60000);
      const nm = (s.text || t('app.name')).replace(/</g, '&lt;');
      const note = s.note ? `<div class="lnote">${String(s.note).replace(/</g, '&lt;')}</div>` : '';
      const dist = s.dist ? `<span class="ldist">⚠ ${num(s.dist)}</span>` : '';
      html += `<div class="logrow"><div class="lt"><span class="dot"></span><span class="nm">${nm}</span></div><div class="lr"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>${st} — ${en}</div><b class="ld">${num(s.min || 0)}${t('stats.minuteUnit')}${dist}</b>${note}</div>`;
    }
    $('logList').innerHTML = html;
  } else {
    $('logList').innerHTML = `<div class="muted" style="font-size:13px;padding:16px 4px">${t('stats.logEmpty')}</div>`;
  }

  // ---------- daily goal ----------
  const todayP = ((S.history || {})[todayK] || {}).pomos || 0;
  const hit = perDay.filter((x) => goal && x.pomos >= goal).length;
  $('goalBar').style.width = Math.min(100, goal ? (todayP / goal) * 100 : 0) + '%';
  $('goalTxt').textContent = `${num(todayP)} / ${num(goal || 0)}`;
  $('goalHint').textContent = goal
    ? (todayP >= goal ? t('stats.goalHit') : t('stats.goalLeft', { n: num(Math.max(0, goal - todayP)) })) + ` · ${t('stats.goalReached', { a: num(hit), b: num(n) })}`
    : t('stats.goalEmpty');

  // panes (the sheet never scrolls)
  document.querySelectorAll('#v-adv [data-p]').forEach((p) => { (p as HTMLElement).hidden = (p as HTMLElement).dataset.p !== statTab; });
  moveInd($('statTab')); moveInd($('statRange'));
}
