import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertCircle, Bot, Send, Sparkles, User } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import { BotOrbAvatar } from './BroadcastAnimations.tsx';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  isError?: boolean;
}

export function TournamentBotCard() {
  const { lang, isAr } = useLanguage();
  const prefersReduced = useReducedMotion();

  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      role: 'model',
      text: isAr
        ? 'أهلاً بيك في أرينا برو! اسألني عن أي بطولة، المواعيد، الجوائز، أو نظام اللعب — ولو في حاجة لسا متحددتش هقولك لسا على طول.'
        : 'Welcome to Arena Pro! Ask me about any tournament, schedules, prizes, or format — if something is not announced yet, I will tell you straight away.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, loading]);

  const quickQuestions = isAr
    ? [
        'إيه البطولات المتاحة دلوقتي؟',
        'مواعيد الماتشات إمتى؟',
        'قيمة الاشتراك والجوائز كام؟',
        'نظام التسجيل في 2v2 و 4v4 إيه؟',
        'مين بطل البطولة؟',
      ]
    : [
        'Which tournaments are open?',
        'When are the match schedules?',
        'What are the entry fees & prizes?',
        'How do 2v2 / 4v4 teams register?',
        'Who is the tournament winner?',
      ];

  const sendQuestion = async (questionText: string) => {
    const clean = questionText.trim();
    if (!clean || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean,
    };

    const nextHistory = messages
      .filter((m) => m.id !== 'welcome' && !m.isError)
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/tournament-bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: clean,
          lang,
          history: nextHistory,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok || !data?.reply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'model',
            isError: true,
            text:
              data?.error ||
              (isAr
                ? 'تعذر الوصول لبوت البطولات حالياً — حاول مرة أخرى.'
                : 'Unable to reach tournament bot right now — please try again.'),
          },
        ]);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `b-${Date.now()}`,
          role: 'model',
          text: String(data.reply),
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'model',
          isError: true,
          text: isAr
            ? 'حصلت مشكلة في الاتصال بالبوت — جرب تاني.'
            : 'Connection error — please try again.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  return (
    <motion.section
      initial={prefersReduced ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className="relative rounded-2xl border border-[#22D3EE]/30 bg-[#0E1222]/95 overflow-hidden shadow-2xl shadow-[#06B6D4]/10"
    >
      <div className="h-[3px] arena-gradient-bar-animated" />
      <div className="arena-grid-bg absolute inset-0 opacity-45 pointer-events-none" />

      {/* Subtle Ambient Corner Glows */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 -end-16 w-52 h-52 rounded-full bg-[#22D3EE]/12 blur-3xl arena-orbit-glow"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-20 -start-16 w-52 h-52 rounded-full bg-[#F02E97]/12 blur-3xl arena-orbit-glow"
        style={{ animationDelay: '-4s' }}
      />

      <div className="relative z-10 p-5 sm:p-6 space-y-4">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-3.5 min-w-0">
            <BotOrbAvatar thinking={loading} />
            <div className="min-w-0">
              <div className="flex items-center flex-wrap gap-2">
                <h2 className="text-base sm:text-lg font-black text-white">
                  {isAr ? 'بوت أرينا برو للبطولات' : 'Arena Pro Tournament Bot'}
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#D4FF00]/15 border border-[#D4FF00]/40 text-[#D4FF00] text-[10px] font-extrabold">
                  <Sparkles className="w-3 h-3" />
                  <span>{isAr ? 'مساعد مباشر' : 'Live Assistant'}</span>
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                {isAr
                  ? 'اسأل عن البطولات والمواعيد والجوائز — ولو حاجة لسا متحددتش هيقولك «لسا».'
                  : 'Ask about tournaments, times, or prizes — replies honestly if not set yet.'}
              </p>
            </div>
          </div>

          <div className="text-[11px] font-mono-num text-[#22D3EE] bg-[#070811]/90 border border-[#22D3EE]/30 rounded-xl px-3 py-1.5 self-start sm:self-center shrink-0">
            {loading
              ? isAr
                ? 'جاري الفحص...'
                : 'Thinking...'
              : isAr
              ? 'متصل ببيانات البطولات'
              : 'Live Data Connected'}
          </div>
        </div>

        {/* Quick Questions */}
        <div className="flex flex-wrap items-center gap-2">
          {quickQuestions.map((q) => (
            <motion.button
              key={q}
              type="button"
              disabled={loading}
              whileHover={prefersReduced ? undefined : { y: -1 }}
              whileTap={prefersReduced ? undefined : { scale: 0.97 }}
              onClick={() => sendQuestion(q)}
              className="min-h-[34px] px-3 py-1.5 rounded-xl bg-[#070811]/90 hover:bg-[#141930] border border-white/10 hover:border-[#D4FF00]/50 text-[11px] font-bold text-slate-200 hover:text-[#D4FF00] transition-colors disabled:opacity-50"
            >
              {q}
            </motion.button>
          ))}
        </div>

        {/* Chat Stream */}
        <div
          ref={scrollRef}
          className="bg-[#070811]/90 border border-white/[0.08] rounded-xl p-3.5 sm:p-4 space-y-3 max-h-[280px] overflow-y-auto bracket-scroll"
        >
          <AnimatePresence initial={false}>
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <motion.div
                  key={msg.id}
                  initial={prefersReduced ? false : { opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  className={`flex items-start gap-2.5 ${isUser ? 'flex-row-reverse' : ''}`}
                >
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                      isUser
                        ? 'bg-[#D4FF00] text-[#070811]'
                        : msg.isError
                        ? 'bg-rose-500/20 border border-rose-500/40 text-rose-300'
                        : 'bg-[#22D3EE]/15 border border-[#22D3EE]/35 text-[#22D3EE]'
                    }`}
                  >
                    {isUser ? (
                      <User className="w-3.5 h-3.5" />
                    ) : msg.isError ? (
                      <AlertCircle className="w-3.5 h-3.5" />
                    ) : (
                      <Bot className="w-3.5 h-3.5" />
                    )}
                  </div>

                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-line ${
                      isUser
                        ? 'bg-[#D4FF00]/15 border border-[#D4FF00]/35 text-white font-semibold'
                        : msg.isError
                        ? 'bg-rose-500/10 border border-rose-500/35 text-rose-200'
                        : 'bg-[#0E1222] border border-white/[0.09] text-slate-100'
                    }`}
                  >
                    {msg.text}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>

          {loading && (
            <motion.div
              initial={prefersReduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex items-center gap-2.5"
            >
              <div className="w-7 h-7 rounded-lg bg-[#22D3EE]/15 border border-[#22D3EE]/35 text-[#22D3EE] flex items-center justify-center shrink-0">
                <Bot className="w-3.5 h-3.5" />
              </div>
              <div className="rounded-2xl bg-[#0E1222] border border-white/[0.09] px-3.5 py-2.5 flex items-center gap-1.5">
                <span className="w-1.5 h-3 rounded-full bg-[#D4FF00] arena-eq-bar" />
                <span
                  className="w-1.5 h-4 rounded-full bg-[#22D3EE] arena-eq-bar"
                  style={{ animationDelay: '150ms' }}
                />
                <span
                  className="w-1.5 h-3 rounded-full bg-[#F472B6] arena-eq-bar"
                  style={{ animationDelay: '300ms' }}
                />
                <span className="text-[11px] text-slate-400 ms-1.5">
                  {isAr ? 'بيراجع بيانات البطولات...' : 'Checking live tournaments...'}
                </span>
              </div>
            </motion.div>
          )}
        </div>

        {/* Input Form */}
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={600}
            disabled={loading}
            placeholder={
              isAr
                ? 'اسألني عن أي بطولة، موعد ماتش، اشتراك، أو جائزة...'
                : 'Ask about any tournament, match schedule, entry fee, or prize...'
            }
            className="flex-1 min-h-[46px] bg-[#070811] border border-white/15 focus:border-[#D4FF00] rounded-xl px-4 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none transition-colors"
          />
          <motion.button
            type="submit"
            disabled={loading || !input.trim()}
            whileTap={prefersReduced ? undefined : { scale: 0.95 }}
            aria-label={isAr ? 'إرسال السؤال' : 'Send question'}
            className="arena-cta-shine min-h-[46px] px-4 sm:px-5 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:bg-slate-800 disabled:text-slate-500 text-[#070811] text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 transition-colors shrink-0"
          >
            <Send className={`w-4 h-4 ${isAr ? '-scale-x-100' : ''}`} />
            <span className="hidden sm:inline">{isAr ? 'اسأل' : 'Ask'}</span>
          </motion.button>
        </form>
      </div>
    </motion.section>
  );
}
