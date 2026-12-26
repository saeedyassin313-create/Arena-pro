import type { Language } from '../i18n/LanguageContext.tsx';
import { translateGroupName, translateLeg, translateRoundName, translateSchedule } from '../i18n/helpers.ts';
import type { ScheduledFixtureMatchItem } from '../types.ts';
import { getDayNameFromDate, parseLocalDateParts } from './scheduling.ts';

export type { ScheduledFixtureMatchItem };

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ARABIC_MONTH_NAMES = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

const ENGLISH_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export interface ParsedFixtureDateDisplay {
  dayOfWeek: string;
  dayNumber: string;
  monthLabel: string;
  timeLabel: string;
  hasDate: boolean;
}

export function parseFixtureDateParts(
  fixture: Pick<
    ScheduledFixtureMatchItem,
    'scheduledDate' | 'scheduledDay' | 'scheduledTime' | 'scheduledPeriod' | 'scheduledAt'
  >,
  lang: Language = 'ar'
): ParsedFixtureDateDisplay {
  const isAr = lang === 'ar';
  let dateStr = (fixture.scheduledDate || '').trim();
  if (!dateStr && fixture.scheduledAt) {
    const isoMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(fixture.scheduledAt);
    if (isoMatch) dateStr = isoMatch[1];
  }

  const parts = parseLocalDateParts(dateStr);
  const rawTime = (fixture.scheduledTime || '').trim();
  const rawPeriod = (fixture.scheduledPeriod || '').trim();
  let timeLabel = [rawTime, rawPeriod].filter(Boolean).join(' ');

  if (!timeLabel && fixture.scheduledAt && fixture.scheduledAt !== 'لم يتحدد') {
    const timeMatch = /(\d{1,2}:\d{2}(?:\s*(?:صباحاً|الضهر|العصر|مساءً|AM|PM))?)/i.exec(
      fixture.scheduledAt
    );
    if (timeMatch) {
      timeLabel = timeMatch[1].trim();
    }
  }

  if (parts) {
    const dayOfWeek =
      (fixture.scheduledDay && isAr
        ? fixture.scheduledDay
        : getDayNameFromDate(dateStr, isAr ? 'ar' : 'en')) ||
      (isAr ? 'اليوم' : 'Matchday');
    const monthLabel = isAr
      ? ARABIC_MONTH_NAMES[parts.month - 1] || ''
      : ENGLISH_MONTH_NAMES[parts.month - 1] || '';

    return {
      dayOfWeek,
      dayNumber: String(parts.day),
      monthLabel,
      timeLabel: timeLabel || (isAr ? 'يتحدد لاحقاً' : 'TBD'),
      hasDate: true,
    };
  }

  const translatedFull = translateSchedule(fixture.scheduledAt || 'لم يتحدد', lang);
  return {
    dayOfWeek: isAr ? 'الموعد' : 'Date',
    dayNumber: '--',
    monthLabel: translatedFull === 'لم يتحدد' || translatedFull === 'TBD' ? (isAr ? 'قريباً' : 'Soon') : translatedFull,
    timeLabel: timeLabel || (translatedFull !== 'لم يتحدد' && translatedFull !== 'TBD' ? translatedFull : isAr ? 'لم يتحدد' : 'TBD'),
    hasDate: false,
  };
}

export interface TeamScheduleEmailTemplateParams {
  recipientName: string;
  teamDisplayName: string;
  tournamentTitle: string;
  gameName?: string;
  venueName?: string;
  prizePool?: string;
  fixtures: ScheduledFixtureMatchItem[];
  appUrl?: string;
  logoUrl?: string;
  senderEmail?: string;
  lang?: Language;
}

export function buildTeamScheduleEmailTemplate(params: TeamScheduleEmailTemplateParams): {
  subject: string;
  text: string;
  html: string;
} {
  const lang: Language = params.lang || 'ar';
  const isAr = lang === 'ar';
  const dir = isAr ? 'rtl' : 'ltr';
  const align = isAr ? 'right' : 'left';

  const recipientName = params.recipientName.trim() || (isAr ? 'اللاعب' : 'Player');
  const teamDisplayName = params.teamDisplayName.trim() || recipientName;
  const tournamentTitle = params.tournamentTitle.trim();
  const gameName = (params.gameName || '').trim();
  const venueName = (params.venueName || '').trim();
  const prizePool = (params.prizePool || '').trim();
  const rawAppUrl = (params.appUrl || '').trim().replace(/\/+$/, '');
  const appUrl = rawAppUrl && rawAppUrl !== 'MY_APP_URL' ? rawAppUrl : '';
  const logoUrl =
    (params.logoUrl || '').trim() ||
    (appUrl ? `${appUrl}/assets/aistudio/arena_pro_bottom_logo.png` : 'cid:arena-pro-logo@arenapro');
  const isHttpLogo = /^https?:\/\//i.test(logoUrl);
  const senderEmail = (params.senderEmail || 'saeedyassin313@gmail.com').trim();
  const fixtures = params.fixtures || [];

  // Natural, non-marketing subject (no emojis, no exclamation marks, no pipes)
  const subject = isAr
    ? `جدول مباريات ${teamDisplayName} في ${tournamentTitle}`
    : `Match schedule for ${teamDisplayName} in ${tournamentTitle}`;

  // Collect date span subtitle (like "سبتمبر وأكتوبر 2026" in the reference fixture sheet)
  const monthSet: string[] = [];
  let yearLabel = '';
  for (const fx of fixtures) {
    const p = parseLocalDateParts(fx.scheduledDate);
    if (p) {
      const mName = isAr ? ARABIC_MONTH_NAMES[p.month - 1] : ENGLISH_MONTH_NAMES[p.month - 1];
      if (mName && !monthSet.includes(mName)) monthSet.push(mName);
      if (!yearLabel) yearLabel = String(p.year);
    }
  }
  const dateRangeSubtitle =
    monthSet.length > 0
      ? `${monthSet.join(isAr ? ' و' : ' & ')}${yearLabel ? ` ${yearLabel}` : ''}`
      : gameName || tournamentTitle;

  // Plain Text Version (sent alongside HTML to prevent spam filtering)
  const textLines: string[] = [
    isAr ? `مرحباً ${recipientName}،` : `Hello ${recipientName},`,
    '',
    isAr
      ? `تم جدولة مواعيد مباريات ${teamDisplayName} في بطولة "${tournamentTitle}"${gameName ? ` (${gameName})` : ''}:`
      : `Here is the scheduled match list for ${teamDisplayName} in "${tournamentTitle}"${gameName ? ` (${gameName})` : ''}:`,
    '',
  ];

  fixtures.forEach((fx, idx) => {
    const parsed = parseFixtureDateParts(fx, lang);
    const groupDisplay = translateGroupName(fx.groupName, lang);
    const roundDisplay = translateRoundName(fx.roundName, lang);
    const legDisplay = fx.leg ? translateLeg(fx.leg, lang) : '';
    const dateLine = parsed.hasDate
      ? `${parsed.dayOfWeek} ${parsed.dayNumber} ${parsed.monthLabel} - ${parsed.timeLabel}`
      : translateSchedule(fx.scheduledAt || 'لم يتحدد', lang);
    const nextTag = fx.isNextUpcoming
      ? isAr
        ? '[المباراة القادمة] '
        : '[Next Match] '
      : '';
    const metaParts = [roundDisplay, groupDisplay, legDisplay, venueName].filter(Boolean);

    if (isAr) {
      textLines.push(`${idx + 1}. ${nextTag}${dateLine}`);
      textLines.push(`   ${fx.teamAName} ضد ${fx.teamBName}`);
      textLines.push(`   ${metaParts.join(' - ')}`);
    } else {
      textLines.push(`${idx + 1}. ${nextTag}${dateLine}`);
      textLines.push(`   ${fx.teamAName} vs ${fx.teamBName}`);
      textLines.push(`   ${metaParts.join(' - ')}`);
    }
    textLines.push('');
  });

  if (venueName) {
    textLines.push(`${isAr ? 'المكان / الصالة' : 'Venue'}: ${venueName}`);
  }
  if (prizePool) {
    textLines.push(`${isAr ? 'مجموع الجوائز' : 'Prize Pool'}: ${prizePool}`);
  }
  if (appUrl) {
    textLines.push(`${isAr ? 'رابط جدول البطولة' : 'Tournament Bracket'}: ${appUrl}`);
  }
  textLines.push('');
  textLines.push(
    isAr
      ? `للاستفسار أو التنسيق يمكنك الرد مباشرة على هذا البريد (${senderEmail}).`
      : `If you have any questions, reply directly to this email (${senderEmail}).`
  );
  textLines.push(isAr ? 'إدارة أرينا برو' : 'Arena Pro Administration');

  const rowsHtml = fixtures
    .map((fx) => {
      const parsed = parseFixtureDateParts(fx, lang);
      const groupDisplay = translateGroupName(fx.groupName, lang);
      const roundDisplay = translateRoundName(fx.roundName, lang);
      const legDisplay = fx.leg ? translateLeg(fx.leg, lang) : '';
      const stripMeta = [roundDisplay, groupDisplay, legDisplay, venueName].filter(Boolean).join(' · ');

      return `
      <tr>
        <td style="padding:0 0 12px 0;">
          ${
            fx.isNextUpcoming
              ? `<div style="text-align:${isAr ? 'left' : 'right'};margin-bottom:0;">
                  <span style="display:inline-block;padding:3px 12px;border-radius:8px 8px 0 0;background-color:#D4FF00;color:#070811;font-size:11px;font-weight:800;">
                    ${isAr ? 'المباراة القادمة' : 'Next Match'}
                  </span>
                </div>`
              : ''
          }
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:${
            logoUrl ? 'rgba(7,8,17,0.82)' : '#070811'
          };border:1px solid ${
            fx.isNextUpcoming ? 'rgba(212,255,0,0.55)' : 'rgba(255,255,255,0.1)'
          };border-radius:12px;overflow:hidden;border-collapse:separate;">
            <tr>
              <td width="92" valign="middle" style="width:92px;background-color:#151B33;background-image:linear-gradient(180deg,rgba(21,27,51,0.92) 0%,rgba(11,15,30,0.92) 100%);border-${isAr ? 'left' : 'right'}:1px solid rgba(255,255,255,0.08);color:#FFFFFF;text-align:center;padding:10px 8px;vertical-align:middle;">
                <div style="font-size:11px;font-weight:700;color:#22D3EE;line-height:1.2;">${escapeHtml(parsed.dayOfWeek)}</div>
                <div style="font-size:26px;font-weight:900;color:#D4FF00;line-height:1.15;margin:2px 0;">${escapeHtml(parsed.dayNumber)}</div>
                <div style="font-size:11px;font-weight:700;color:#CBD5E1;line-height:1.2;">${escapeHtml(parsed.monthLabel)}</div>
              </td>
              <td valign="middle" style="padding:10px 12px 0 12px;background-color:${
                logoUrl ? 'rgba(7,8,17,0.78)' : '#070811'
              };">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td width="37%" valign="middle" style="text-align:center;font-size:14px;font-weight:800;color:#FFFFFF;padding:4px;">
                      ${escapeHtml(fx.teamAName)}
                    </td>
                    <td width="26%" valign="middle" style="text-align:center;padding:4px 2px;">
                      <div style="font-size:18px;font-weight:900;font-style:italic;color:#F02E97;line-height:1.1;letter-spacing:0.5px;">VS</div>
                      <div style="margin-top:4px;">
                        <span style="display:inline-block;padding:3px 9px;border-radius:6px;background-color:#0E2A38;border:1px solid rgba(34,211,238,0.4);color:#22D3EE;font-size:11px;font-weight:700;white-space:nowrap;">
                          ${escapeHtml(parsed.timeLabel)}
                        </span>
                      </div>
                    </td>
                    <td width="37%" valign="middle" style="text-align:center;font-size:14px;font-weight:800;color:#FFFFFF;padding:4px;">
                      ${escapeHtml(fx.teamBName)}
                    </td>
                  </tr>
                </table>
                <div style="margin:8px -12px 0 -12px;background-color:#11162B;border-top:1px solid rgba(255,255,255,0.06);color:#CBD5E1;font-size:11px;font-weight:700;text-align:center;padding:6px 10px;">
                  ${escapeHtml(stripMeta)}
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#070811;font-family:Arial,Helvetica,sans-serif;color:#E2E8F0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;margin:0 auto;background-color:#0E1222;border:1px solid rgba(212,255,0,0.28);border-radius:16px;overflow:hidden;">
    <tr>
      <td style="height:4px;background:linear-gradient(90deg,#F02E97,#7C3AED,#06B6D4);"></td>
    </tr>
    <tr>
      <td style="padding:20px 24px 16px 24px;background-color:#070811;border-bottom:1px solid rgba(255,255,255,0.08);text-align:center;">
        ${
          logoUrl
            ? `<div style="margin:0 auto 10px auto;text-align:center;">
                <img src="${escapeHtml(logoUrl)}" alt="Arena Pro" width="136" style="display:inline-block;width:136px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />
              </div>`
            : ''
        }
        <div style="font-size:12px;font-weight:700;color:#94A3B8;margin-bottom:4px;">
          ${escapeHtml(tournamentTitle)}
        </div>
        <h1 style="margin:0;font-size:22px;line-height:1.35;color:#FFFFFF;font-weight:900;">
          ${
            isAr
              ? `مباريات <span style="color:#D4FF00;">${escapeHtml(teamDisplayName)}</span> القادمة`
              : `Upcoming Matches for <span style="color:#D4FF00;">${escapeHtml(teamDisplayName)}</span>`
          }
        </h1>
        <div style="margin-top:10px;">
          <span style="display:inline-block;padding:4px 14px;border-radius:6px;background-color:#0E2A38;border:1px solid rgba(34,211,238,0.35);color:#22D3EE;font-size:12px;font-weight:700;">
            ${escapeHtml(dateRangeSubtitle)}
          </span>
        </div>
      </td>
    </tr>
    <tr>
      <td ${
        isHttpLogo ? `background="${escapeHtml(logoUrl)}"` : ''
      } style="padding:18px 20px 6px 20px;text-align:${align};background-color:#0E1222;${
        isHttpLogo
          ? `background-image:url('${escapeHtml(
              logoUrl
            )}');background-repeat:no-repeat;background-position:center center;background-size:240px auto;`
          : ''
      }">
        <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#CBD5E1;">
          ${
            isAr
              ? `مرحباً ${escapeHtml(recipientName)}، إليك جدول مواعيد مباريات فريقك المعتمدة في البطولة:`
              : `Hello ${escapeHtml(recipientName)}, here is the confirmed match schedule for your team:`
          }
        </p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${rowsHtml}
        </table>
      </td>
    </tr>
    ${
      appUrl
        ? `<tr>
      <td style="padding:6px 24px 20px 24px;text-align:center;">
        <a href="${escapeHtml(appUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 24px;border-radius:10px;background-color:#D4FF00;color:#070811;font-size:13px;font-weight:800;text-decoration:none;">
          ${isAr ? 'عرض جدول البطولة الكامل' : 'View Full Tournament Bracket'}
        </a>
      </td>
    </tr>`
        : ''
    }
    <tr>
      <td style="padding:14px 24px;background-color:#070811;border-top:1px solid rgba(255,255,255,0.08);text-align:center;font-size:11px;color:#94A3B8;line-height:1.6;">
        ${
          isAr
            ? `أرسلت هذه الرسالة من إدارة أرينا برو. للرد أو الاستفسار: <span style="color:#D4FF00;direction:ltr;display:inline-block;">${escapeHtml(senderEmail)}</span>`
            : `Sent by Arena Pro Administration. Reply to: <span style="color:#D4FF00;">${escapeHtml(senderEmail)}</span>`
        }
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject,
    text: textLines.join('\n'),
    html,
  };
}

export interface PlayerEmailTemplateParams {
  playerName: string;
  tournamentTitle: string;
  gameName?: string;
  groupName: string;
  scheduledAt: string;
  matchLabel?: string;
  opponentName?: string;
  venueName?: string;
  prizePool?: string;
  entryFee?: string;
  appUrl?: string;
  logoUrl?: string;
  senderEmail?: string;
  lang?: Language;
}

export function buildPlayerEmailTemplate(params: PlayerEmailTemplateParams): {
  subject: string;
  text: string;
  html: string;
} {
  const lang: Language = params.lang || 'ar';
  const isAr = lang === 'ar';

  const playerName = params.playerName.trim() || (isAr ? 'اللاعب' : 'Player');
  const tournamentTitle = params.tournamentTitle.trim();
  const gameName = (params.gameName || '').trim();
  const groupName = params.groupName.trim();
  const scheduledDisplay = translateSchedule(params.scheduledAt || 'لم يتحدد', lang);
  const matchLabel = (params.matchLabel || '').trim();
  const opponentName = (params.opponentName || '').trim();
  const venueName = (params.venueName || '').trim();
  const prizePool = (params.prizePool || '').trim();
  const entryFee = (params.entryFee || '').trim();
  const rawAppUrl = (params.appUrl || '').trim().replace(/\/+$/, '');
  const appUrl = rawAppUrl && rawAppUrl !== 'MY_APP_URL' ? rawAppUrl : '';
  const logoUrl =
    (params.logoUrl || '').trim() ||
    (appUrl ? `${appUrl}/assets/aistudio/arena_pro_bottom_logo.png` : 'cid:arena-pro-logo@arenapro');
  const isHttpLogo = /^https?:\/\//i.test(logoUrl);
  const senderEmail = (params.senderEmail || 'saeedyassin313@gmail.com').trim();

  // Natural subject line without emojis, pipes, or exclamation marks
  const subject = isAr
    ? `تحديث موعد مشاركتك في ${tournamentTitle} (${groupName})`
    : `Match schedule update for ${tournamentTitle} (${groupName})`;

  const textLines = [
    isAr ? `مرحباً ${playerName}،` : `Hello ${playerName},`,
    '',
    isAr
      ? `تم تحديث تفاصيل مباراتك في بطولة "${tournamentTitle}":`
      : `Your match details in "${tournamentTitle}" have been updated:`,
    gameName ? `${isAr ? 'اللعبة' : 'Game'}: ${gameName}` : '',
    `${isAr ? 'المجموعة' : 'Group'}: ${groupName}`,
    matchLabel ? `${isAr ? 'المواجهة' : 'Match'}: ${matchLabel}` : '',
    opponentName ? `${isAr ? 'المنافس' : 'Opponent'}: ${opponentName}` : '',
    `${isAr ? 'الموعد' : 'Schedule'}: ${scheduledDisplay}`,
    venueName ? `${isAr ? 'المكان / الصالة' : 'Venue'}: ${venueName}` : '',
    prizePool ? `${isAr ? 'مجموع الجوائز' : 'Prize Pool'}: ${prizePool}` : '',
    entryFee ? `${isAr ? 'رسوم الاشتراك' : 'Entry Fee'}: ${entryFee}` : '',
    appUrl ? `${isAr ? 'رابط البطولة' : 'Tournament Page'}: ${appUrl}` : '',
    '',
    isAr
      ? `يمكنك الرد على هذا البريد (${senderEmail}) في حال وجود أي استفسار.`
      : `Reply to ${senderEmail} if you have any questions.`,
  ].filter(Boolean);

  const dir = isAr ? 'rtl' : 'ltr';
  const align = isAr ? 'right' : 'left';

  const detailRow = (label: string, value: string, accent = '#FFFFFF') => `
    <tr>
      <td style="padding:10px 14px;border-bottom:1px solid rgba(255,255,255,0.08);color:#94A3B8;font-size:13px;width:36%;text-align:${align};">${escapeHtml(label)}</td>
      <td style="padding:10px 14px;border-bottom:1px solid rgba(255,255,255,0.08);color:${accent};font-size:14px;font-weight:700;text-align:${align};">${escapeHtml(value)}</td>
    </tr>
  `;

  const html = `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#070811;font-family:Arial,Helvetica,sans-serif;color:#E2E8F0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background-color:#0E1222;border:1px solid rgba(212,255,0,0.28);border-radius:16px;overflow:hidden;">
    <tr>
      <td style="height:4px;background:linear-gradient(90deg,#F02E97,#7C3AED,#06B6D4);"></td>
    </tr>
    <tr>
      <td style="padding:20px 24px 12px 24px;border-bottom:1px solid rgba(255,255,255,0.08);text-align:center;">
        ${
          logoUrl
            ? `<div style="margin:0 auto 10px auto;text-align:center;">
                <img src="${escapeHtml(logoUrl)}" alt="Arena Pro" width="124" style="display:inline-block;width:124px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />
              </div>`
            : ''
        }
        <div style="font-size:12px;font-weight:700;color:#22D3EE;text-align:${align};">
          ${isAr ? 'أرينا برو' : 'Arena Pro'}
        </div>
        <h1 style="margin:8px 0 6px 0;font-size:20px;line-height:1.4;color:#FFFFFF;text-align:${align};">
          ${isAr ? `مرحباً ${escapeHtml(playerName)}` : `Hello ${escapeHtml(playerName)}`}
        </h1>
        <p style="margin:0;font-size:14px;line-height:1.6;color:#CBD5E1;text-align:${align};">
          ${
            isAr
              ? `إليك تفاصيل مجموعتك وموعد مواجهتك في بطولة <strong style="color:#D4FF00;">${escapeHtml(tournamentTitle)}</strong>:`
              : `Here are your group and match schedule details for <strong style="color:#D4FF00;">${escapeHtml(tournamentTitle)}</strong>:`
          }
        </p>
      </td>
    </tr>
    <tr>
      <td ${
        isHttpLogo ? `background="${escapeHtml(logoUrl)}"` : ''
      } style="padding:16px 24px 20px 24px;background-color:#0E1222;${
        isHttpLogo
          ? `background-image:url('${escapeHtml(
              logoUrl
            )}');background-repeat:no-repeat;background-position:center center;background-size:220px auto;`
          : ''
      }">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:${
          logoUrl ? 'rgba(7,8,17,0.80)' : '#070811'
        };border:1px solid rgba(255,255,255,0.1);border-radius:12px;overflow:hidden;">
          ${gameName ? detailRow(isAr ? 'اللعبة' : 'Game', gameName, '#22D3EE') : ''}
          ${detailRow(isAr ? 'المجموعة' : 'Group', groupName, '#22D3EE')}
          ${matchLabel ? detailRow(isAr ? 'المواجهة' : 'Match', matchLabel, '#FFFFFF') : ''}
          ${opponentName ? detailRow(isAr ? 'المنافس' : 'Opponent', opponentName, '#F02E97') : ''}
          ${detailRow(isAr ? 'الموعد' : 'Schedule', scheduledDisplay, '#D4FF00')}
          ${venueName ? detailRow(isAr ? 'الصالة / المكان' : 'Venue', venueName, '#E2E8F0') : ''}
          ${prizePool ? detailRow(isAr ? 'مجموع الجوائز' : 'Prize Pool', prizePool, '#34D399') : ''}
          ${entryFee ? detailRow(isAr ? 'رسوم الاشتراك' : 'Entry Fee', entryFee, '#FBBF24') : ''}
        </table>
      </td>
    </tr>
    ${
      appUrl
        ? `<tr>
      <td style="padding:0 24px 24px 24px;text-align:center;">
        <a href="${escapeHtml(appUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 24px;border-radius:10px;background-color:#D4FF00;color:#070811;font-size:13px;font-weight:800;text-decoration:none;">
          ${isAr ? 'فتح جدول البطولة' : 'Open Tournament Bracket'}
        </a>
      </td>
    </tr>`
        : ''
    }
    <tr>
      <td style="padding:14px 24px;background-color:#070811;border-top:1px solid rgba(255,255,255,0.08);text-align:center;font-size:11px;color:#94A3B8;">
        ${
          isAr
            ? `أرسلت من إدارة أرينا برو (<span style="color:#D4FF00;direction:ltr;display:inline-block;">${escapeHtml(senderEmail)}</span>).`
            : `Sent by Arena Pro Administration (<span style="color:#D4FF00;">${escapeHtml(senderEmail)}</span>).`
        }
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject,
    text: textLines.join('\n'),
    html,
  };
}
