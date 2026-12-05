/** 60 Hz'lik kare aralığı (ms). Çizimler 60 Hz ekrana göre ayarlı. */
const STEP = 1000 / 60;
/** rAF zaman damgalarındaki titreşime tolerans (60 Hz ekranda hiçbir kare atlanmasın). */
const SLACK = 2;

/**
 * Canvas animasyon döngüsü.
 * - Tuval görünmezken durur: yığında alttaki ekranlar (display: none, 0×0) ya da kaydırılıp
 *   dışarıda kalan tuvaller kare çizmez. Görünür olunca kaldığı zamandan değil, güncel
 *   zamandan devam eder (çizimler zaman damgasıyla).
 * - 90/120/144 Hz ekranlarda saniyede ~60 kare çizer: görüntü 60 Hz ile aynı, iş yarı yarıya.
 * Dönen işlev döngüyü kalıcı olarak durdurur.
 */
export function runCanvasLoop(cv: HTMLCanvasElement, frame: (ms: number) => void): () => void {
  let raf = 0;
  let due = 0;
  let visible = true;
  let stopped = false;

  const tick = (ms: number) => {
    raf = 0;
    if (stopped || !visible) return;
    raf = requestAnimationFrame(tick);
    if (ms < due - SLACK) return;
    due = Math.max(due + STEP, ms);
    frame(ms);
  };
  const resume = () => {
    if (!raf && !stopped && visible) raf = requestAnimationFrame(tick);
  };

  let io: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      if (!e) return;
      visible = e.isIntersecting;
      if (visible) resume();
      else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    });
    io.observe(cv);
  }
  resume();

  return () => {
    stopped = true;
    io?.disconnect();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
}
