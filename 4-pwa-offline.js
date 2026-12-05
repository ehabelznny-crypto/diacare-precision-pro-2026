// ═══ LAYER 0.6: PWA OFFLINE (المرحلة 3) — يستبدل PWA.init القديم (الذي لم يكن يعمل فعلياً) ═══
const OfflineUI = {
  init() {
    if (document.getElementById('offlineChip')) return;
    const chip = document.createElement('div'); chip.id = 'offlineChip'; chip.setAttribute('role', 'status');
    chip.textContent = '📴 بلا إنترنت — بياناتك محفوظة على جهازك'; chip.hidden = navigator.onLine;
    document.body.appendChild(chip);
    addEventListener('online', () => { chip.hidden = true; }); addEventListener('offline', () => { chip.hidden = false; });
  },
};
const TabLabels = {
  L: { ar: { home:'الرئيسية', meal:'الوجبات', meds:'الأدوية', labs:'التحاليل', ir:'الهدأة', cgm:'CGM', predict:'التنبؤ', lifestyle:'نمط الحياة', longevity:'العمر', profile:'الملف', more:'المزيد' },
           en: { home:'Home', meal:'Meals', meds:'Meds', labs:'Labs', ir:'Remission', cgm:'CGM', predict:'Forecast', lifestyle:'Lifestyle', longevity:'Age', profile:'Profile', more:'More' } },
  apply() {
    const dict = this.L[I18n.current] || this.L.en;
    document.querySelectorAll('.tab-btn').forEach(b => {
      const icon = b.querySelector('.tab-ico')?.textContent || b.textContent.trim();
      const label = dict[b.dataset.tab] || b.dataset.tab;
      b.innerHTML = ''; const i = document.createElement('span'); i.className = 'tab-ico'; i.textContent = icon;
      const l = document.createElement('span'); l.className = 'tab-lbl'; l.textContent = label;
      b.append(i, l); b.setAttribute('aria-label', label);
    });
  },
};
{ const _apply = I18n.applyAll.bind(I18n); I18n.applyAll = function () { _apply(); TabLabels.apply(); }; }
Router.onChange(tab => document.querySelector(`.tab-btn[data-tab="${tab}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest' }));

// تُسجَّل فوراً (قبل شاشة القفل) كي لا يفوتنا حدث التثبيت ولا تأخر التخزين للعمل بلا نت
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(r => r.update().catch(() => {})).catch(e => Logger.info('sw_register_failed', { err: String(e) }));
addEventListener('beforeinstallprompt', e => { e.preventDefault(); PWA._deferredPrompt = e; });
addEventListener('appinstalled', () => { PWA._deferredPrompt = null; document.getElementById('installBanner').hidden = true; ToastManager.show('✅ تم التثبيت', 'success'); });
OfflineUI.init();

PWA.init = function () {
  navigator.storage?.persist?.().catch(() => {});     // يمنع المتصفح من حذف بياناتك عند امتلاء المساحة
  TabLabels.apply();
  try {
    if (this._deferredPrompt && !localStorage.getItem('pwa_dismissed')) { document.getElementById('installBanner').hidden = false; I18n.applyAll(); }
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !navigator.standalone;
    if (ios && !localStorage.getItem('ios_hint_dismissed')) {
      const h = document.createElement('div'); h.id = 'iosHint';
      h.innerHTML = '📱 للتثبيت على الآيفون: اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية».<br>';
      const b = document.createElement('button'); b.textContent = 'حسناً'; b.onclick = () => { h.remove(); try { localStorage.setItem('ios_hint_dismissed', '1'); } catch {} };
      h.appendChild(b); document.body.appendChild(h);
    }
  } catch {}
};
