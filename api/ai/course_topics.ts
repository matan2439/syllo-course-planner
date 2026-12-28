/**
 * T3 — normalized topic knowledge, extracted from the official course-content
 * field and mapped through a controlled, versioned vocabulary.
 *
 * ── Why this source ─────────────────────────────────────────────────────────
 * The K8A audit measured `נושאי לימוד` at 2/23 documents and rejected topic
 * alignment on that basis. It was measuring the wrong thing: `נושאי לימוד` is an
 * optional sub-heading INSIDE the official `תוכן הקורס ומטרתו` section, and that
 * section is present on 23/23 acquired documents. It is a labelled, official
 * course-content field — not narrative page text, not navigation, not a
 * lecturer biography, and not the course title.
 *
 * ── Why the exclusion rule is load-bearing ──────────────────────────────────
 * The same section frequently contains PREREQUISITE and RECOMMENDATION clauses
 * naming other subjects: 0542-3792 lists "מכניקת המוצקים" and "מכניקת הזורמים"
 * as prerequisites and recommends studying "אלקטרוניקה בסיסית ומעבר חום"
 * alongside. Mapping those would assert that the course teaches solid mechanics,
 * fluid mechanics and electronics — which it does not. Those clauses are removed
 * by a deterministic rule before any mapping happens, using the document's own
 * discourse markers.
 *
 * ── What this module refuses to do ──────────────────────────────────────────
 *   - no arbitrary substring matching (phrase boundaries are enforced, so
 *     "החומר הנלמד" cannot become materials science);
 *   - no mapping from the course TITLE;
 *   - no LLM, no semantic expansion, no inferred career value;
 *   - an ambiguous phrase produces NO assertion — it is disclosed instead, so a
 *     reviewer can see what was deliberately not mapped.
 *
 * Absence of a topic is NOT a claim that the course omits it. Prose that does
 * not mention robotics does not establish that the course has no robotics
 * content, so a topic is only ever asserted TRUE or left unknown. Consumers must
 * therefore count affirmative topics only, and never penalise silence.
 */
import type { SyllabusDocument } from './syllabus_source';

export const TOPIC_MAPPER_VERSION = 'topic-map/1.1.0';

/**
 * Only domains actually evidenced by official wording in the acquired corpus.
 * Nothing is added here because a user asked for it.
 */
export const TOPIC_IDS = [
  // Mechanical Engineering topics
  'engineering_design',
  'finite_element_analysis',
  'solid_mechanics',
  'robotics',
  'control',
  'manufacturing',
  'materials',
  'thermofluids',
  'energy_systems',
  'programming_electronics',
  // Electrical Engineering topics
  'communications_networking',
  'signal_processing',
  'machine_learning',
  'analog_digital_circuits',
  'electromagnetics',
  'vlsi_chip_design',
  'optics_photonics',
  'biomedical_electronics',
  'quantum_information',
  'power_systems',
  'embedded_systems',
  // Computer Science topics (ml_ai/computer_systems reuse machine_learning /
  // embedded_systems above)
  'algorithms',
  'data_structures',
  'theory_of_computation',
  'software_engineering',
  'compilers',
  'mathematics',
  'probability_statistics',
  // Industrial Engineering topics, above its three official clusters
  'operations_logistics',
  'management',
  'information_systems_data',
  // Mechanical biomechanics (the one ME capability with no topic until now)
  'biomechanics',
] as const;
export type TopicId = (typeof TOPIC_IDS)[number];

export type TopicStatus = 'current' | 'stale' | 'conflicting';

export interface TopicAssertion {
  topicId: TopicId;
  /** The official phrase, verbatim, so the mapping can be audited. */
  rawWording: string;
  language: 'he' | 'en';
  /** The document this came from. */
  evidenceId: string;
  sourceRef: string;
  academicYear: number | string;
  /**
   * Measured, not assumed: across the five multi-group courses in the acquired
   * corpus the content section is byte-identical between groups, so it
   * describes the course, not a section.
   */
  scope: 'course';
  mapperVersion: string;
  confidence: number;
  ambiguous: boolean;
  status: TopicStatus;
}

export interface CourseTopicExtraction {
  courseId: string;
  academicYear: number | string;
  /** Whether the official content section existed at all. */
  contentAvailable: boolean;
  assertions: TopicAssertion[];
  /** Official phrases that matched an AMBIGUOUS entry and were left unmapped. */
  ambiguousPhrases: string[];
}

// ── the official content section ─────────────────────────────────────────────

const CONTENT_START = /תוכן\s+הקורס\s+ומטרתו/;
const CONTENT_END = /לסילבוס\s+המפורט|הסילבוס\s+המפורט\s+מפורסם|מטלות\s+הקורס|-->/;

/**
 * Clauses that describe OTHER courses rather than this one. Everything from the
 * marker to the end of its sentence is removed before mapping.
 */
const EXCLUDED_CLAUSE = /(דרישות\s+קדם|קורסי\s+קדם|מומלץ\s+ללמוד|מומלץ\s+לקחת|רקע\s+נדרש|חומר\s+רשות)/;
/** A sentence ends at a full stop followed by whitespace — so "3.5" is not one. */
const SENTENCE_END = /\.(?=\s|$)/;

/** The official content section of a document, or undefined when it has none. */
export function officialContentSection(doc: SyllabusDocument): string | undefined {
  const text = (doc.text ?? '').replace(/ /g, ' ');
  const start = CONTENT_START.exec(text);
  if (!start) return undefined;
  const rest = text.slice(start.index + start[0].length);
  const end = CONTENT_END.exec(rest);
  // Preserve paragraph boundaries: prerequisite/recommendation blocks in the
  // official template are sometimes terminated by a blank line rather than a
  // full stop. Flattening all whitespace first makes that authoritative
  // boundary unrecoverable and can erase the following course-content prose.
  const section = (end ? rest.slice(0, end.index) : rest)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n{2,} */g, '\n\n')
    .replace(/ *\n */g, '\n')
    .trim();
  return section.length > 0 ? section : undefined;
}

/** Drop every prerequisite/recommendation clause, keeping the rest verbatim. */
export function contentWithoutForeignClauses(section: string): string {
  let out = '';
  let rest = section;
  for (;;) {
    const m = EXCLUDED_CLAUSE.exec(rest);
    if (!m) return `${out}${rest}`;
    out += rest.slice(0, m.index);
    const after = rest.slice(m.index);
    const sentenceStop = SENTENCE_END.exec(after);
    const paragraphStop = /\n\s*\n/.exec(after);
    const sentenceAt = sentenceStop?.index ?? Number.POSITIVE_INFINITY;
    const paragraphAt = paragraphStop?.index ?? Number.POSITIVE_INFINITY;
    const stopAt = Math.min(sentenceAt, paragraphAt);
    if (!Number.isFinite(stopAt)) return out; // the clause runs to the end
    rest = after.slice(stopAt + (paragraphAt < sentenceAt ? paragraphStop![0].length : 1));
  }
}

// ── the controlled vocabulary ────────────────────────────────────────────────

interface VocabularyEntry {
  topicId: TopicId;
  /** Official phrases, exactly as the corpus spells them. */
  phrases: string[];
  confidence: number;
}

/**
 * Every phrase below was observed in an official document in the acquired
 * corpus. Deliberately specific: bare `תכן` and bare `חומר` are NOT here,
 * because both occur in the corpus with unrelated meanings.
 */
const VOCABULARY: VocabularyEntry[] = [
  {
    topicId: 'engineering_design',
    phrases: ['תכן (עיצוב) הנדסי', 'תכן הנדסי', 'עיצוב הנדסי', 'העיצוב ההנדסי', 'שיטות תכן', 'תכן מכני',
      'תכנון ראשוני', 'תכנון מפורט', 'לתכן פתרון', 'עיצוב מוצר', 'product design', 'engineering design'],
    confidence: 0.9,
  },
  {
    topicId: 'finite_element_analysis',
    phrases: ['אלמנטים סופיים', 'FEA', 'ANSYS'],
    confidence: 0.95,
  },
  {
    topicId: 'solid_mechanics',
    phrases: ['מכניקת המוצקים', 'מכניקת מוצקים', 'חוזק חומרים', 'solid mechanics'],
    confidence: 0.9,
  },
  {
    topicId: 'robotics',
    phrases: ['זרוע רובוטית', 'רובוטיקה', 'רובוט', 'קינמטיקה', 'RRT', 'robotics'],
    confidence: 0.9,
  },
  {
    topicId: 'control',
    phrases: ['בקרים', 'זיהוי מערכת', 'תכנון תנועה', 'תכנון מסלול', 'משוב כוח', 'מכאטרונית', 'מכאטרוניקה', 'control systems'],
    confidence: 0.9,
  },
  {
    topicId: 'manufacturing',
    phrases: ['תהליכי ייצור', 'תהליכי עיבוד', 'עיבוד שבבי', 'ייצור', 'הדפסה תלת-מימדית', 'הדפסת תלת-מימד',
      'הדפסה תלת מימדית', 'הדפסת תלת מימד', 'הזרקה', 'Injection Molding', 'טיב פני שטח'],
    confidence: 0.9,
  },
  {
    topicId: 'materials',
    phrases: ['חומרים הנדסיים', 'תכונות החומר', 'עולם החומר', 'פולימרים', 'מבנה מטלוגרפי', 'נתכי', 'טיפולים תרמיים'],
    confidence: 0.9,
  },
  {
    topicId: 'thermofluids',
    phrases: ['מעבר חום', 'מכניקת הזורמים', 'תרמודינמיקה', 'זרימה', 'מחליפי החום', 'מחליפי חום',
      'מיזוג אוויר', 'נוויה-סטוקס', 'אווירודינמיים', 'גל הלם'],
    confidence: 0.9,
  },
  {
    topicId: 'energy_systems',
    // Specific energy-system equipment/process wording from the official
    // corpus. Bare "energy"/"אנרגיה" is deliberately excluded: conservation
    // of energy in an unrelated mechanics equation is not evidence that the
    // course teaches energy systems.
    phrases: ['מערכות קירור ומיזוג אוויר', 'משאבת חום', 'refrigeration system', 'heat pump'],
    confidence: 0.9,
  },
  {
    topicId: 'programming_electronics',
    phrases: ['תכנות', 'מיקרו-בקר', 'מעגל חשמלי', 'חיישנים', 'עיבוד אותות', 'אלקטרוניקה', 'ארדואינו'],
    confidence: 0.9,
  },
  // ── Electrical Engineering vocabulary ────────────────────────────────────────
  // Phrases characteristic of official TAU EE syllabi. The same conservative
  // constraints apply: boundary-enforced phrase matching, no title mining, no
  // inference from context. Only added for topicIds new in the EE extension;
  // 'programming_electronics' above already covers basic circuit and sensor work.
  {
    topicId: 'communications_networking',
    phrases: [
      'ערוצי תקשורת', 'תורת האינפורמציה', 'קידוד ערוץ', 'מודולציה', 'רב-גישה',
      'ניצולת הספקטרום', 'רשת תקשורת', 'פרוטוקולי תקשורת', 'communication channel',
      'channel capacity', 'channel coding', 'modulation', 'multiple access',
      'information theory', 'network protocol',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'signal_processing',
    phrases: [
      'עיבוד אותות ספרתי', 'המרת פורייה', 'פילטרים דיגיטליים', 'ניתוח ספקטרלי',
      'אות ומערכת', 'דגימה ושחזור', 'ממירי A/D', 'digital filter', 'spectral analysis',
      'discrete Fourier transform', 'DFT', 'FFT', 'sampling theorem', 'Z-transform',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'machine_learning',
    phrases: [
      'למידת מכונה', 'למידה עמוקה', 'רשתות עצביות', 'רשת עצבית', 'בינה מלאכותית',
      'סיווג', 'אשכול', 'רגרסיה', 'machine learning', 'deep learning',
      'neural network', 'reinforcement learning', 'supervised learning',
      'convolutional neural', 'transformer', 'gradient descent',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'analog_digital_circuits',
    phrases: [
      'מעגלים אנלוגיים', 'מעגלים ספרתיים', 'מגבר תפעולי', 'טרנזיסטור', 'דיודה',
      'מעגלים אלקטרוניים', 'לוגיקה ספרתית', 'שערים לוגיים', 'רשמים', 'מונים',
      'analog circuit', 'operational amplifier', 'transistor', 'MOSFET', 'BJT',
      'digital logic', 'combinational circuit', 'sequential circuit', 'flip-flop',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'electromagnetics',
    phrases: [
      'שדה אלקטרומגנטי', 'גלים אלקטרומגנטיים', 'קרינה אלקטרומגנטית', 'אנטנות',
      'מיקרוגל', 'התפשטות גלים', 'שדה חשמלי', 'שדה מגנטי', 'electromagnetic field',
      'electromagnetic wave', 'Maxwell equations', 'antenna', 'microwave',
      'wave propagation', 'transmission line', 'radiation', 'electromagnetic',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'vlsi_chip_design',
    phrases: [
      'מעגלים משולבים', 'עיצוב VLSI', 'סינתזה לוגית', 'מיפוי טכנולוגי', 'הנחת פיזית',
      'נתיב קריטי', 'כלי EDA', 'VLSI', 'integrated circuit design', 'logic synthesis',
      'place and route', 'static timing analysis', 'HDL', 'Verilog', 'VHDL',
      'hardware description language', 'CMOS design',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'optics_photonics',
    phrases: [
      'אופטיקה', 'סיבים אופטיים', 'לייזר', 'פוטוניקה', 'פיזיקת הלייזר',
      'סיב אופטי', 'עדשות', 'ספקטרוסקופיה', 'optics', 'photonics', 'laser',
      'optical fiber', 'electromagnetic spectrum', 'optical communication',
      'waveguide', 'holography', 'photodetector',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'biomedical_electronics',
    phrases: [
      'ביואלקטרוניקה', 'אלקטרו-פיסיולוגיה', 'אות ביולוגי', 'מכשיר רפואי',
      'ביואימפדנס', 'EEG', 'ECG', 'EMG', 'bioelectronics', 'bioimpedance',
      'physiological signal', 'neural recording', 'medical device', 'biosensor',
      'bio-instrumentation',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'quantum_information',
    phrases: [
      'מחשוב קוונטי', 'אינפורמציה קוונטית', 'ביט קוונטי', 'קיוביט', 'שזירה קוונטית',
      'הצפנה קוונטית', 'אלגוריתמים קוונטיים', 'quantum computing', 'quantum information',
      'qubit', 'quantum entanglement', 'quantum cryptography', 'quantum algorithm',
      'quantum circuit', 'superposition',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'power_systems',
    phrases: [
      'אלקטרוניקת הספק', 'המרת אנרגיה', 'ממיר', 'הינע חשמלי', 'מנוע חשמלי',
      'מערכת חשמל', 'רשת חשמל', 'כוח חשמלי', 'power electronics', 'power converter',
      'electric drive', 'power system', 'renewable energy', 'inverter', 'rectifier',
      'DC-DC converter', 'grid-connected', 'electric motor',
    ],
    confidence: 0.9,
  },
  {
    topicId: 'embedded_systems',
    phrases: [
      'מערכות משובצות', 'מעבד', 'מיקרו-עיבד', 'ארכיטקטורת מחשב', 'מערכת הפעלה',
      'תכנות מערכתי', 'RTOS', 'embedded system', 'microprocessor', 'computer architecture',
      'operating system', 'real-time system', 'memory hierarchy', 'pipeline',
      'instruction set', 'cache memory', 'hardware-software interface',
    ],
    confidence: 0.9,
  },
  // ── Computer Science / Industrial Engineering vocabulary ──────────────────
  // Same standard as the EE extension: phrases grounded in the official
  // program course names and cluster categories on the committed CS/IE
  // boards, boundary-enforced, never mapped from a title. Bare generic words
  // ('מערכות', 'נתונים', 'ניהול' alone in an unrelated clause) stay out where
  // they would over-claim; compounds carry the meaning.
  {
    topicId: 'algorithms',
    phrases: ['אלגוריתמים', 'תכנון אלגוריתמים', 'ניתוח אלגוריתמים', 'אלגוריתמי קירוב',
      'algorithms', 'algorithm design', 'approximation algorithms'],
    confidence: 0.9,
  },
  {
    topicId: 'data_structures',
    phrases: ['מבני נתונים', 'data structures', 'concurrent data structures'],
    confidence: 0.9,
  },
  {
    topicId: 'theory_of_computation',
    phrases: ['סיבוכיות', 'אוטומטים', 'חישוביות', 'תורת החישוביות', 'complexity theory',
      'automata theory', 'computability'],
    confidence: 0.9,
  },
  {
    topicId: 'software_engineering',
    phrases: ['הנדסת תוכנה', 'אימות תוכנה', 'software engineering', 'software verification'],
    confidence: 0.9,
  },
  {
    topicId: 'compilers',
    phrases: ['קומפילציה', 'מהדרים', 'שפות תכנות', 'compilation', 'compiler', 'programming languages'],
    confidence: 0.9,
  },
  {
    topicId: 'mathematics',
    phrases: ['קומבינטוריקה', 'תורת המספרים', 'טופולוגיה', 'גיאומטריה חישובית',
      'combinatorics', 'number theory', 'topology', 'computational geometry'],
    confidence: 0.9,
  },
  {
    topicId: 'probability_statistics',
    phrases: ['הסתברות', 'סטטיסטיקה', 'ניתוח סטטיסטי', 'probability', 'statistics',
      'statistical analysis'],
    confidence: 0.9,
  },
  {
    topicId: 'operations_logistics',
    phrases: ['לוגיסטיקה', 'מערכות לוגיסטיות', 'ניהול מלאי', 'מערכות מלאי', 'שרשרת אספקה',
      'מערכות שירות', 'חקר ביצועים', 'logistics', 'inventory management', 'supply chain',
      'operations research', 'queueing'],
    confidence: 0.9,
  },
  {
    topicId: 'management',
    phrases: ['ניהול משאבי אנוש', 'ניהול פרוייקטים', 'ניהול פרויקטים', 'התנהגות ארגונית',
      'ניתוח החלטות', 'שיווק', 'מימון חברות', 'human resources management',
      'project management', 'organizational behavior', 'decision analysis', 'marketing'],
    confidence: 0.9,
  },
  {
    topicId: 'information_systems_data',
    phrases: ['מערכות מידע', 'הנדסת נתונים', 'נתוני עתק', 'איחזור מידע', 'מערכות המלצה',
      'information systems', 'data engineering', 'big data', 'information retrieval',
      'recommender systems'],
    confidence: 0.9,
  },
  {
    topicId: 'biomechanics',
    phrases: ['ביומכניקה', 'הנדסת רקמות', 'תאים ורקמות', 'ביו-רפואי', 'ביופיזיקה',
      'biomechanics', 'tissue engineering', 'biomedical engineering'],
    confidence: 0.9,
  },
];

/**
 * Phrases that genuinely occur in the corpus with more than one meaning. They
 * are detected and DISCLOSED, never mapped — `בקרה` appears in 0542-4391 meaning
 * control of the solution process, not control engineering.
 */
const AMBIGUOUS_PHRASES = ['בקרה', 'תכן', 'חומר', 'אנליזה', 'מודל'];

/** Hebrew single-letter prefixes that attach to a following word. */
const PREFIXES = 'והבלמשכ';
const LETTER = /[֐-׿A-Za-z0-9]/;

/**
 * Every boundary-respecting occurrence of `phrase`. A match must not sit inside
 * a longer word: the character before must be a non-letter (optionally one
 * Hebrew prefix letter after a non-letter), and the character after must be a
 * non-letter. This is what stops `רובוט` matching inside `רובוטיקה` and
 * `חומר` matching inside `החומר הנלמד` when only a longer phrase is listed.
 */
function occurrences(haystack: string, phrase: string): number[] {
  const hits: number[] = [];
  let from = 0;
  for (;;) {
    const i = haystack.indexOf(phrase, from);
    if (i < 0) return hits;
    from = i + 1;
    const after = haystack[i + phrase.length];
    if (after !== undefined && LETTER.test(after)) continue;
    const before = haystack[i - 1];
    if (before === undefined || !LETTER.test(before)) { hits.push(i); continue; }
    // Allow exactly one attached Hebrew prefix letter.
    const beforeThat = haystack[i - 2];
    if (PREFIXES.includes(before) && (beforeThat === undefined || !LETTER.test(beforeThat))) hits.push(i);
  }
}

const isEnglish = (phrase: string): boolean => /^[\x20-\x7E]+$/.test(phrase);

/**
 * Extract normalized topic assertions from one official document.
 *
 * `requestedYear` marks assertions from another academic year as `stale` rather
 * than dropping them, so staleness is disclosed rather than silently applied.
 */
export function extractCourseTopics(
  doc: SyllabusDocument,
  opts: { academicYear?: number | string } = {},
): CourseTopicExtraction {
  const section = officialContentSection(doc);
  const base = {
    courseId: doc.courseId,
    academicYear: doc.academicYear,
    contentAvailable: section !== undefined,
  };
  if (section === undefined) return { ...base, assertions: [], ambiguousPhrases: [] };

  const body = contentWithoutForeignClauses(section);
  const requested = opts.academicYear ?? doc.academicYear;
  const status: TopicStatus = String(requested) === String(doc.academicYear) ? 'current' : 'stale';

  const assertions: TopicAssertion[] = [];
  for (const entry of VOCABULARY) {
    for (const phrase of entry.phrases) {
      for (const at of occurrences(body, phrase)) {
        assertions.push({
          topicId: entry.topicId,
          rawWording: body.slice(at, at + phrase.length),
          language: isEnglish(phrase) ? 'en' : 'he',
          evidenceId: doc.contentHash,
          sourceRef: doc.sourceUrl,
          academicYear: doc.academicYear,
          scope: 'course',
          mapperVersion: TOPIC_MAPPER_VERSION,
          confidence: entry.confidence,
          ambiguous: false,
          status,
        });
      }
    }
  }

  const ambiguousPhrases = AMBIGUOUS_PHRASES.filter((p) => occurrences(body, p).length > 0);

  // Deterministic order: topic, then wording, then position in the document.
  assertions.sort((a, b) =>
    a.topicId < b.topicId ? -1 : a.topicId > b.topicId ? 1 : a.rawWording < b.rawWording ? -1 : a.rawWording > b.rawWording ? 1 : 0,
  );
  return { ...base, assertions, ambiguousPhrases };
}

/**
 * The set of topics a course SUPPORTS, from all its documents.
 *
 * Duplicate evidence never counts twice: a topic stated in three documents, or
 * three times in one document, is one supported topic. Stale and ambiguous
 * assertions do not contribute.
 */
export function supportedTopics(extractions: CourseTopicExtraction[]): Set<TopicId> {
  const out = new Set<TopicId>();
  for (const e of extractions) {
    for (const a of e.assertions) if (a.status === 'current' && !a.ambiguous) out.add(a.topicId);
  }
  return out;
}
