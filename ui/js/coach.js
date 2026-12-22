// Puts the core's remarks into words. No DOM in here, so it can be tested.
import { durationText } from './format.js';

const MIN = 60e3;

const examWhen = (title, days) =>
  days <= 0 ? `${title} sınavı bugün.` : days === 1 ? `${title} sınavı yarın.` : `${title} sınavına ${days} gün var.`;

const SENTENCES = {
  long_stretch: (r) => `${durationText(r.focus_ms)} boyunca neredeyse hiç ara vermedin, kısa bir mola iyi gelir.`,
  exam_behind: (r) => `${r.title} için günde ${durationText(r.needed_ms)} gerekiyor, son günlerde ${
    r.average_ms < MIN ? 'bu derse çalışma kaydı yok' : `ortalaman ${durationText(r.average_ms)}`}.`,
  exam_neglected: (r) => `${examWhen(r.title, r.days_left)} ${
    r.days_since == null ? 'Bu derse henüz çalışma kaydı yok.' : `Bu derse en son ${r.days_since} gün önce çalıştın.`}`,
  versus_usual: (r) => (r.today_ms < MIN
    ? `Bu saate kadar genelde ${durationText(r.usual_ms)} çalışmış oluyorsun, bugün henüz başlamadın.`
    : `Bugün ${durationText(r.today_ms)} çalıştın, bu saate kadar genelde ${durationText(r.usual_ms)} oluyordu.`),
  chopped_up: (r) => `Bugün ${r.count} kez oturdun, ortalama ${durationText(r.average_ms)} sürdü. Daha kısa bir plan işini kolaylaştırabilir.`,
  week_change: (r) => `Geçen haftanın bu anına göre ${durationText(Math.abs(r.this_ms - r.last_ms))} ${r.this_ms > r.last_ms ? 'öndesin' : 'geridesin'}.`,
  top_subject: (r) => `Bu hafta en çok ${r.subject} çalıştın, sürenin %${r.percent} kadarı ona gitti.`,
  best_hours: (r) => `En çok ${r.start_hour}–${r.end_hour} saatleri arasında çalışıyorsun, son iki haftanın %${r.percent} kadarı o aralıkta.`,
  learning: (r) => `${r.days_left} gün daha çalışınca günlerini karşılaştırıp yorumlamaya başlayacağım.`,
};

export const remarkText = (remark) => SENTENCES[remark.kind]?.(remark) ?? '';

/** The one remark a break shows. They take turns from break to break, but a missed rest can't wait. */
export function pickRemark(remarks, cycle) {
  const useful = remarks.filter((r) => r.kind !== 'learning');
  if (!useful.length) return null;
  return useful[0].kind === 'long_stretch' ? useful[0] : useful[cycle % useful.length];
}
