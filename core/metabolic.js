// DiaCare Core v1 — منطق أيضي نقي (بدون DOM ولا شبكة ولا تخزين). كل دالة قابلة للاختبار.
// المراجع: ADA Standards of Care، الإجماع الدولي لـ CGM/TIR (Battelino 2019)، إجماع ADA للهدأة (Riddle 2021).
export const GLUCOSE = Object.freeze({ MIN: 20, MAX: 600 });
export const BANDS = Object.freeze({ L2: 54, L1: 70, HIGH: 180, VHIGH: 250 });

export function validateGlucose(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return { ok: false, reason: 'not_a_number' };
  if (n < GLUCOSE.MIN || n > GLUCOSE.MAX) return { ok: false, reason: 'out_of_range' };
  return { ok: true, value: Math.round(n) };
}

export function classifyGlucose(mgdl) {
  if (mgdl < BANDS.L2) return { band: 'hypo_l2', urgent: true };
  if (mgdl < BANDS.L1) return { band: 'hypo_l1', urgent: true };
  if (mgdl <= BANDS.HIGH) return { band: 'in_range', urgent: false };
  if (mgdl <= BANDS.VHIGH) return { band: 'high', urgent: false };
  return { band: 'very_high', urgent: false };
}

// readings: [{t: epochMs, v: mg/dL}]
export function summarize(readings, { minCount = 10 } = {}) {
  const vals = readings.map(r => r.v).filter(v => validateGlucose(v).ok);
  if (vals.length < minCount) return { sufficient: false, count: vals.length, needed: minCount };
  const n = vals.length, mean = vals.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const pct = f => +(100 * vals.filter(f).length / n).toFixed(1);
  return {
    sufficient: true, count: n, mean: +mean.toFixed(1), sd: +sd.toFixed(1),
    cv: +(100 * sd / mean).toFixed(1),            // هدف CV ≤ 36%
    gmi: +(3.31 + 0.02392 * mean).toFixed(2),     // تقدير تراكمي وليس بديلاً عن المختبر
    tir: pct(v => v >= 70 && v <= 180),
    tbr1: pct(v => v >= 54 && v < 70), tbr2: pct(v => v < 54),
    tar1: pct(v => v > 180 && v <= 250), tar2: pct(v => v > 250),
  };
}

export const a1cToEag = a => +(28.7 * a - 46.7).toFixed(0);

// الهدأة وفق إجماع ADA: A1c < 6.5% بعد ≥ 3 أشهر من إيقاف كل أدوية خفض السكر.
export function remissionStatus({ a1c, a1cDate, lastGlucoseLoweringDrugStop, onDrugs, now = Date.now() }) {
  const DAY = 864e5;
  if (onDrugs) return { status: 'on_medication', note: 'ضبط دوائي — لا يُحتسب هدأة.' };
  if (!(a1c > 0) || !a1cDate) return { status: 'insufficient', note: 'يلزم تحليل تراكمي مختبري.' };
  if (!lastGlucoseLoweringDrugStop) return { status: 'insufficient', note: 'تاريخ إيقاف الدواء غير مسجّل.' };
  if (a1cDate - lastGlucoseLoweringDrugStop < 90 * DAY)
    return { status: 'pending_wait', note: 'التحليل قبل مرور 3 أشهر على الإيقاف.', retestAfter: lastGlucoseLoweringDrugStop + 90 * DAY };
  if (now - a1cDate > 180 * DAY) return { status: 'stale', note: 'التحليل أقدم من 6 أشهر.' };
  return a1c < 6.5 ? { status: 'remission', note: 'يحقق معيار الهدأة؛ يؤكده الطبيب.' }
                   : { status: 'not_met', note: 'التراكمي ≥ 6.5%.' };
}

// تنبيهات أمان فقط — لا جرعات ولا توصية بتعديل دواء.
export function safetyFlags({ lastGlucose, onInsulinOrSU, weightLossPctRecent, carbRestrictionActive, recentHypoCount7d }) {
  const f = [];
  if (lastGlucose != null && lastGlucose < 70) f.push({ code: 'HYPO_NOW', severity: lastGlucose < 54 ? 'critical' : 'high' });
  if (onInsulinOrSU && (weightLossPctRecent >= 5 || carbRestrictionActive)) f.push({ code: 'DOSE_REVIEW_DOCTOR', severity: 'high' });
  if (recentHypoCount7d >= 2) f.push({ code: 'RECURRENT_HYPO', severity: 'high' });
  return f;
}

// ── المرحلة 4 ──
// HbA1c تقديري من متوسط قراءات متقطعة (معادلة ADAG). يختلف عن GMI الخاص بأجهزة CGM.
export const eA1c = mean => +((mean + 46.7) / 28.7).toFixed(1);

// تغيّر الوزن (%) بين أول وآخر قياس داخل النافذة؛ يتطلب قياسين بينهما 7 أيام على الأقل. السالب = فقدان.
export function weightChange(entries, days = 30, now = Date.now()) {
  const win = entries.filter(e => e.w > 0 && e.t >= now - days * 864e5 && e.t <= now).sort((a, b) => a.t - b.t);
  if (win.length < 2) return null;
  const first = win[0], last = win[win.length - 1];
  if (last.t - first.t < 7 * 864e5) return null;
  return { pct: +(((last.w - first.w) / first.w) * 100).toFixed(1), from: first.w, to: last.w, days: Math.round((last.t - first.t) / 864e5) };
}

// فرق التقدير عن التحليل المخبري؛ الفروق ≥0.5% شائعة وتعود لاختلافات فردية.
export function a1cDiscordance(est, lab, threshold = 0.5) {
  const diff = +(est - lab).toFixed(1);
  return { diff, flag: Math.abs(diff) >= threshold };
}

// عدد نوبات الهبوط (قراءات <70 متتالية بفاصل ≤30 دقيقة = نوبة واحدة) خلال آخر days يوماً.
export function hypoEpisodes(readings, { days = 7, now = Date.now(), gapMin = 30 } = {}) {
  const lows = readings.filter(r => r.v < 70 && r.t >= now - days * 864e5 && r.t <= now).sort((a, b) => a.t - b.t);
  let n = 0, prev = null;
  for (const r of lows) { if (prev === null || r.t - prev > gapMin * 60000) n++; prev = r.t; }
  return n;
}

// دمج قائمتين بالمعرّف (الأحدث _sync يفوز)؛ العناصر بلا id تُحفظ بمفتاح الوقت+القيمة ولا تُحذف.
export function unionById(a = [], b = []) {
  const m = new Map();
  for (const i of [...a, ...b]) {
    if (!i) continue;
    const k = i.id || `${i.timestamp}|${i.value ?? i.weight ?? i.totalCarbs ?? ''}`;
    const ex = m.get(k);
    if (!ex || (i._sync?.updatedAt || 0) > (ex._sync?.updatedAt || 0)) m.set(k, i);
  }
  return [...m.values()].sort((x, y) => (x.timestamp || x.createdAt || 0) - (y.timestamp || y.createdAt || 0));
}

// ── المرحلة 5 ──
// تقدّم الوزن منذ أول قياس مسجَّل. lossKg موجب = فقدان.
export function weightProgress(entries) {
  const e = entries.filter(x => x.w > 0).sort((a, b) => a.t - b.t);
  if (e.length < 2) return null;
  const first = e[0], last = e[e.length - 1];
  return { baseline: first.w, latest: last.w, lossKg: +(first.w - last.w).toFixed(1), lossPct: +(((first.w - last.w) / first.w) * 100).toFixed(1), days: Math.round((last.t - first.t) / 864e5) };
}

// نسبة الهدأة عند 12 شهراً حسب الوزن المفقود في تجربة DiRECT (Lean 2018, Lancet): 0% / 7% / 34% / 57% / 86%.
// ارتباط داخل برنامج مُشرَف عليه (نوع ثانٍ ≤6 سنوات من التشخيص، بلا أنسولين) وليس وعداً فردياً.
export function directTier(lossKg) {
  if (!(lossKg > 0)) return { band: 'لا فقدان وزن', pct: 0 };
  if (lossKg < 5) return { band: 'أقل من 5 كجم', pct: 7 };
  if (lossKg < 10) return { band: '5 إلى 10 كجم', pct: 34 };
  if (lossKg < 15) return { band: '10 إلى 15 كجم', pct: 57 };
  return { band: '15 كجم فأكثر', pct: 86 };
}

// نموذج تقرير المتابعة (بيانات خام قابلة للاختبار؛ العرض في الواجهة).
export function buildReportModel(data, { days = 14, now = Date.now(), hideName = false } = {}) {
  const since = now - days * 864e5;
  const pool = [...(data.readings || []).map(r => ({ t: r.timestamp, v: r.value, src: 'manual' })), ...(data.cgmReadings || []).map(r => ({ t: r.timestamp, v: r.value, src: 'cgm' }))]
    .filter(x => x.t >= since && x.t <= now).sort((a, b) => a.t - b.t);
  const glucose = summarize(pool, { minCount: 10 });
  const hasCgm = pool.some(x => x.src === 'cgm');
  const p = data.profile || {};
  return {
    days, generatedAt: now, hideName, name: hideName ? null : (p.name || null), type: p.diabetesType || null, age: p.age || null,
    glucose, hasCgm, est: glucose.sufficient ? (hasCgm ? glucose.gmi : eA1c(glucose.mean)) : null, readingCount: pool.length,
    hypoEpisodes: hypoEpisodes(pool, { days, now }),
    labs: (data.labs || []).filter(l => l.type === 'hba1c').sort((a, b) => b.timestamp - a.timestamp).slice(0, 4).map(l => ({ value: l.value, timestamp: l.timestamp })),
    weight: weightChange((data.measurements || []).filter(x => x.weight).map(x => ({ t: x.timestamp, w: x.weight })), 90, now),
    meds: (p.medications || []).filter(m => !m.stoppedAt).map(m => ({ name: m.nameEn || m.nameAr, active: m.active, strength: m.strength })),
    insulinDoses: (data.insulinDoses || []).filter(d => d.timestamp >= since).length,
  };
}

// ── المرحلة 6: التحقق من المدخلات وتوحيدها ──
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩', FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
// توحيد النص: NFKC، أرقام عربية/فارسية → لاتينية، حذف محارف التحكم، دمج المسافات، قص الطول.
export const normalizeText = (s, max = 60) => String(s ?? '').normalize('NFKC')
  .replace(/[٠-٩]/g, d => AR_DIGITS.indexOf(d)).replace(/[۰-۹]/g, d => FA_DIGITS.indexOf(d))
  .replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

const LAB_RANGES = { hba1c: [3, 20, '%'], fbg: [20, 600, 'mg/dL'], insulin: [0.5, 500, 'µU/mL'], tg: [10, 5000, 'mg/dL'], creatinine: [0.1, 20, 'mg/dL'], chol: [50, 800, 'mg/dL'], ldl: [10, 600, 'mg/dL'], hdl: [5, 200, 'mg/dL'] };
export function validateLab(type, v) {
  const r = LAB_RANGES[type]; if (!r) return { ok: false, reason: 'نوع تحليل غير معروف.' };
  const n = Number(v);
  if (!Number.isFinite(n)) return { ok: false, reason: 'أدخل قيمة رقمية.' };
  if (n < r[0] || n > r[1]) return { ok: false, reason: `القيمة خارج المعقول (${r[0]}–${r[1]} ${r[2]}). راجع الرقم.` };
  return { ok: true, value: +n.toFixed(2) };
}

export function validateProfile({ name, weight, height, age, waist, diagYears }) {
  const n = normalizeText(name, 60);
  if (n.length < 2) return { ok: false, reason: 'الاسم قصير جداً.' };
  const inR = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!inR(weight, 20, 300)) return { ok: false, reason: 'الوزن يجب أن يكون بين 20 و300 كجم.' };
  if (!inR(height, 80, 250)) return { ok: false, reason: 'الطول يجب أن يكون بين 80 و250 سم.' };
  if (!inR(age, 1, 120)) return { ok: false, reason: 'العمر يجب أن يكون بين 1 و120.' };
  if (waist != null && !Number.isNaN(waist) && !inR(waist, 40, 200)) return { ok: false, reason: 'الخصر يجب أن يكون بين 40 و200 سم.' };
  const dy = Number.isFinite(diagYears) ? diagYears : 0;
  if (!inR(dy, 0, 80) || dy > age) return { ok: false, reason: 'سنوات التشخيص غير منطقية بالنسبة للعمر.' };
  return { ok: true, clean: { name: n } };
}

// تاريخ تحليل بصيغة YYYY-MM-DD: ليس مستقبلياً ولا أقدم من 10 سنوات. تاريخ اليوم = الآن. الفراغ = الآن.
export function validateDate(str, now = Date.now()) {
  if (!str) return { ok: true, ts: now };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str); if (!m) return { ok: false, reason: 'صيغة التاريخ غير صحيحة.' };
  const [y, mo, d] = [+m[1], +m[2], +m[3]], dt = new Date(y, mo - 1, d, 12, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return { ok: false, reason: 'تاريخ غير موجود.' };
  const t = new Date(now), same = t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d;
  if (same) return { ok: true, ts: now };
  if (dt.getTime() > now) return { ok: false, reason: 'لا يمكن تسجيل تحليل بتاريخ مستقبلي.' };
  if (dt.getTime() < now - 10 * 365 * 864e5) return { ok: false, reason: 'التاريخ قديم جداً (أكثر من 10 سنوات).' };
  return { ok: true, ts: dt.getTime() };
}

export function validateUsername(s) {
  const u = normalizeText(s, 30).toLowerCase();
  return /^[a-z0-9_.-]{3,30}$/.test(u) ? { ok: true, value: u } : { ok: false, reason: 'اسم المستخدم: 3–30 حرفاً لاتينياً صغيراً أو أرقاماً أو (_ . -) بلا مسافات.' };
}
