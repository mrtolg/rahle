// Puts the core's remarks into words. No DOM in here, so it can be tested.
import { durationText, pad2 } from './format.js';

const MIN = 60e3;

const amount = (ms) => (ms < MIN ? '1 dk’dan az' : durationText(ms));

const examWhen = (title, days) =>
  days <= 0 ? `Bugün sınav var: ${title}.` : days === 1 ? `Yarın sınav var: ${title}.` : `${title} için ${days} gün kaldı.`;

const SENTENCES = {
  long_stretch: (r) => `${durationText(r.focus_ms)} boyunca neredeyse hiç ara vermedin. Masadan kalkıp biraz yürümek iyi gelir.`,
  exam_behind: (r) => `${r.title} için günde ${durationText(r.needed_ms)} gerekiyor, son günlerde ${
    r.average_ms <= 0 ? 'bu ders adıyla kayıtlı çalışma yok' : `ortalaman ${amount(r.average_ms)}`}.`,
  exam_neglected: (r) => `${examWhen(r.title, r.days_left)} ${
    r.days_since == null ? 'Bu ders adıyla kayıtlı çalışma yok.' : `Bu derse en son ${r.days_since} gün önce çalıştın.`}`,
  versus_usual: (r) => (r.today_ms <= 0
    ? `Bu saate kadar genelde ${durationText(r.usual_ms)} çalışmış oluyorsun, bugün henüz başlamadın.`
    : `Bugün ${amount(r.today_ms)} çalıştın, bu saate kadar genelde ${durationText(r.usual_ms)} oluyordu.`),
  chopped_up: (r) => `Bugün ${r.count} kez masaya oturdun, her seferi ortalama ${durationText(r.average_ms)} sürdü. Daha kısa bir plan işini kolaylaştırabilir.`,
  week_change: (r) => `Geçen haftanın bu anına göre ${durationText(Math.abs(r.this_ms - r.last_ms))} ${r.this_ms > r.last_ms ? 'öndesin' : 'geridesin'}.`,
  top_subject: (r) => `Bu hafta en çok ${r.subject} çalıştın, sürenin %${r.percent} kadarı ona gitti.`,
  best_hours: (r) => `En çok ${pad2(r.start_hour)}–${pad2(r.end_hour)} saatleri arasında çalışıyorsun, son iki haftadaki çalışmanın %${r.percent} kadarı o aralıkta.`,
  learning: (r) => `${r.days_left} gün daha çalışınca günlerini karşılaştırıp yorumlamaya başlayacağım.`,
};

export const remarkText = (remark) => SENTENCES[remark.kind]?.(remark) ?? '';

/** The one remark a break shows. They take turns from break to break, but a missed rest can't wait. */
export function pickRemark(remarks, cycle) {
  const useful = remarks.filter((r) => r.kind !== 'learning');
  if (!useful.length) return null;
  return useful[0].kind === 'long_stretch' ? useful[0] : useful[cycle % useful.length];
}
