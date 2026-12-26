import type { BracketParticipant, LiveFeedItem, Tournament } from '../types.ts';

export const DUMMY_PLAYER_NAME_POOL: readonly string[] = [
  'صقر القاهرة',
  'نمر الإسكندرية',
  'أسد الجيزة',
  'ذئب المعادي',
  'نسر الدلتا',
  'فارس الصعيد',
  'برق الزمالك',
  'رعد التجمع',
  'شبح الأرينا',
  'سيف النيل',
  'حوت السويس',
  'عاصفة المنصورة',
  'صياد طنطا',
  'نجم بورسعيد',
  'بطل أكتوبر',
  'فهد مدينة نصر',
  'قناص الملاعب',
  'عملاق أرينا',
  'دبابة شبرا',
  'أبطال القمة',
  'فرسان النيل',
  'تنين حلوان',
  'فريق المجد',
  'شعلة الدقي',
  'صقور الهرم',
  'محارب العبور',
  'سهم الإسكندرية',
  'عاصفة الشروق',
  'نخبة المهندسين',
  'ملوك السيرفر',
  'فريق التحدي',
  'أساطير الكأس',
];

const DUMMY_NAME_SET = new Set(DUMMY_PLAYER_NAME_POOL.map((n) => n.trim().toLowerCase()));

export function isDummyGeneratedName(name?: string | null): boolean {
  const clean = String(name || '').trim().toLowerCase();
  if (!clean) return false;
  if (DUMMY_NAME_SET.has(clean)) return true;
  if (/^(?:لاعب تجريبي|فريق تجريبي)\s+\d+$/.test(clean)) return true;
  for (const base of DUMMY_NAME_SET) {
    if (clean.startsWith(`${base} `) && /^\d+$/.test(clean.slice(base.length + 1).trim())) {
      return true;
    }
  }
  return false;
}

export function isDummyLiveFeedItem(
  item: LiveFeedItem,
  tournaments: Tournament[] = []
): boolean {
  if (
    isDummyGeneratedName(item.participantAName) ||
    isDummyGeneratedName(item.participantBName) ||
    isDummyGeneratedName(item.winnerName)
  ) {
    return true;
  }

  const targetTournament = tournaments.find((t) => t.id === item.tournamentId);
  if (targetTournament) {
    const participants: BracketParticipant[] = [];
    for (const r of targetTournament.rounds || []) {
      for (const m of r.matches || []) {
        if (m.participantA) participants.push(m.participantA);
        if (m.participantB) participants.push(m.participantB);
      }
    }
    const aKey = String(item.participantAName || '').trim().toLowerCase();
    const bKey = String(item.participantBName || '').trim().toLowerCase();
    const matchedDummy = participants.some(
      (p) =>
        Boolean(p.isDummy) &&
        ((p.name && (p.name.trim().toLowerCase() === aKey || p.name.trim().toLowerCase() === bKey)) ||
          (p.teamName &&
            (p.teamName.trim().toLowerCase() === aKey || p.teamName.trim().toLowerCase() === bKey)))
    );
    if (matchedDummy) return true;
  }

  return false;
}

export function filterOutDummyLiveFeed(
  items: LiveFeedItem[] = [],
  tournaments: Tournament[] = []
): LiveFeedItem[] {
  return items.filter((item) => !isDummyLiveFeedItem(item, tournaments));
}
