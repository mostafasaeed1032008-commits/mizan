'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type QuoteKind = 'quran' | 'hadith' | 'sahaba' | 'salaf' | 'mizan';

interface Quote {
  k: QuoteKind;
  t: string;
  s: string;
}

const QUOTES: Quote[] = [
  { k: 'hadith', t: 'نعمتانِ مغبونٌ فيهما كثيرٌ من الناس: الصحةُ والفراغ.', s: 'حديث شريف، رواه البخاري' },
  { k: 'hadith', t: 'احرِصْ على ما ينفعُك، واستعِنْ باللهِ ولا تعجِز.', s: 'حديث شريف، رواه مسلم' },
  { k: 'hadith', t: 'أحبُّ الأعمالِ إلى اللهِ أدومُها وإن قلَّ.', s: 'حديث شريف، متفق عليه' },
  { k: 'hadith', t: 'إنما الأعمالُ بالنيّات، وإنما لكلِّ امرئٍ ما نوى.', s: 'حديث شريف، متفق عليه' },
  { k: 'hadith', t: 'اللهمَّ بارِكْ لأمّتي في بُكورِها.', s: 'حديث شريف، رواه أبو داود والترمذي' },
  { k: 'hadith', t: 'من سلك طريقًا يلتمسُ فيه علمًا، سهّل اللهُ له به طريقًا إلى الجنة.', s: 'حديث شريف، رواه مسلم' },
  { k: 'sahaba', t: 'حاسِبوا أنفسَكم قبل أن تُحاسَبوا، وزِنوا أنفسَكم قبل أن تُوزَنوا.', s: 'عمر بن الخطاب رضي الله عنه' },
  { k: 'sahaba', t: 'ما ندمتُ على شيءٍ ندَمي على يومٍ غربت شمسُه، نقص فيه أجلي ولم يزد فيه عملي.', s: 'يُروى عن عبد الله بن مسعود رضي الله عنه' },
  { k: 'salaf', t: 'يا ابنَ آدم، إنما أنت أيّام؛ فإذا ذهب يومُك ذهب بعضُك.', s: 'الحسن البصري رحمه الله' },
  { k: 'salaf', t: 'سُئل الإمام أحمد: متى الراحة؟ قال: عند أولِ قدمٍ أضعُها في الجنة.', s: 'الإمام أحمد بن حنبل رحمه الله' },
  { k: 'salaf', t: 'بقدرِ الكدِّ تُكتسَبُ المعالي، ومن طلبَ العُلا سهِرَ الليالي.', s: 'يُنسب إلى الإمام الشافعي رحمه الله' },
  { k: 'quran', t: 'وَأَن لَّيْسَ لِلْإِنسَانِ إِلَّا مَا سَعَىٰ', s: 'سورة النجم' },
  { k: 'quran', t: 'فَإِذَا فَرَغْتَ فَانصَبْ وَإِلَىٰ رَبِّكَ فَارْغَب', s: 'سورة الشرح' },
  { k: 'quran', t: 'إِنَّ اللَّهَ لَا يُغَيِّرُ مَا بِقَوْمٍ حَتَّىٰ يُغَيِّرُوا مَا بِأَنفُسِهِمْ', s: 'سورة الرعد' },
  { k: 'mizan', t: 'حجرٌ فوق حجر، يقومُ المحراب.', s: 'من ميزان' },
  { k: 'mizan', t: 'ابدأ ساعة، والحماس يلحقك.', s: 'من ميزان' },
  { k: 'mizan', t: 'اللي بيذاكر النهارده، بيشكر نفسه بكرة.', s: 'من ميزان' },
];

/**
 * كلمة اليوم: آية أو حديث أو قول من الصحابة والسلف، بتتبدل كل 16 ثانية.
 * التبديل مربوط بنهاية شريط الوقت عشان يفضل متزامن مع الحركة.
 */
export function QuoteCard() {
  const [index, setIndex] = useState(0);
  const [out, setOut] = useState(false);
  const [paused, setPaused] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const show = useCallback((next: number) => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
    }
    setOut(true);
    timeoutRef.current = window.setTimeout(() => {
      setIndex(((next % QUOTES.length) + QUOTES.length) % QUOTES.length);
      setOut(false);
    }, 380);
  }, []);

  const quote = QUOTES[index];

  return (
    <section
      className={`mz-quote ${out ? 'is-out' : ''}`}
      data-kind={quote.k}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-live="polite"
      aria-label="كلمة اليوم"
    >
      <svg className="mz-quote-orn" viewBox="0 0 60 78" aria-hidden="true">
        <path className="mz-quote-arch" d="M6 74V34a24 24 0 0 1 48 0v40z" />
        <path className="mz-quote-arch2" d="M14 74V35a16 16 0 0 1 32 0v39z" />
        <path className="mz-quote-moon" d="M32 7.2A6 6 0 1 0 32 19.8A7.4 7.4 0 0 1 32 7.2Z" />
      </svg>

      <div className="mz-quote-body">
        <blockquote className="mz-quote-text">
          {quote.k === 'quran' ? `﴿ ${quote.t} ﴾` : quote.t}
        </blockquote>
        <cite className="mz-quote-src">{quote.s}</cite>
      </div>

      <div className="mz-quote-ctrl">
        <button
          className="mz-quote-btn"
          type="button"
          onClick={() => show(index - 1)}
          aria-label="الكلمة السابقة"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
        <button
          className="mz-quote-btn"
          type="button"
          onClick={() => show(index + 1)}
          aria-label="الكلمة التالية"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
      </div>

      <span className="mz-quote-timer" aria-hidden="true">
        <i
          key={index}
          style={{ animationPlayState: paused ? 'paused' : 'running' }}
          onAnimationEnd={() => show(index + 1)}
        />
      </span>
    </section>
  );
}
