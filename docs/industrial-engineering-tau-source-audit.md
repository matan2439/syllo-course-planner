# התואר הבא ב-TAU — ביקורת מקור: הנדסת תעשייה וניהול (חד-חוגי)

תאריך שליפה: 2026-12-27. מסמך מחקר בלבד — אין כאן registry/spec/קוד, אין
תוכנית חדשה נרשמת, ואין שינוי באתר החי. כל עובדה להלן ממקור רשמי של
אוניברסיטת תל אביב בלבד; מה שלא אומת מסומן במפורש כ"לא מאומת" ואין להסיק
ממנו נתון לתוכנית. הפורמט עוקב אחרי `docs/cs-tau-source-audit.md`, וההתאמה
נמדדת מול הצ'קליסט הגנרי ב-`docs/program-onboarding.md`.

## למה דווקא תעשייה וניהול — השוואת מועמדים

מצב הרג'יסטרי היום (`data/config/programs.json`, main `61e6637`): הנדסה
מכנית 2027 live (וגם 2025 ומסלול ביורפואי 2025 מסומנים live בלי נתונים
committed — ראה `docs/data-gaps.md`), הנדסת חשמל 2027 draft, מדעי המחשב
2027 draft. מפת ההרחבה (`EXPANSION-ROADMAP.md` §2, מחוץ לריפו) קובעת את
הסדר בתוך הנדסה: חשמל, ואז תעשייה וניהול, ביורפואית, חומרים. שלושת
המועמדים נבדקו מול מקורות רשמיים תשפ"ז:

| מועמד | tcid (תשפ"ז, `shana=2026`) | מכסה מאומתת | התאמה למודל הגנרי |
|---|---|---|---|
| **הנדסת תעשייה וניהול חד-חוגי** | `8913` (ראה הסתייגות למטה) | **182 ש"ס**, מספר יחיד | 4 שנים כמו ME/EE; שלושה מקבצי בחירה = קטגוריות עם מינימום; שאר רוח של הפקולטה להנדסה; קורס בחירה פקולטי בשנה ד' |
| הנדסה ביו-רפואית חד-חוגי | `7623` | 190 ש"ס | 4 שנים, אבל ארבעה מסלולי התמחות + אשכול קדם-רפואה, תנאי נוכחות בשנה ג', קורס מרוכז מוגבל מקומות, ובלבול מול "מסלול ביורפואי" של מכנית שכבר ברג'יסטרי בלי נתונים |
| מדע והנדסה של חומרים חד-חוגי | `7843` | **178–179 ש"ס (טווח)** — 161 חובה + 12 בחירה (11–12) + 6 הומניים | מכסת טווח לא נכנסת ל-`total_required_credits` יחיד בלי החלטת מודל; בנוסף קיים וריאנט תואר כפול עם כימיה (230 ש"ס, 9 סמסטרים) שמבלבל את הזהות |

המסקנה: **תעשייה וניהול היא המועמד הבא** — ראשונה בסדר מפת הדרכים, מכסה
יחידה, אותה פקולטה ואותו מבנה לוח (שנים א'–ב' מוקדם, ג'–ד' ראשי) כמו
ME/EE, והמקבצים שלה הם בדיוק קטגוריות-עם-מינימום שהמודל הגנרי כבר אוכף
(`min_credits`/`min_courses`/`max_*`/`group_minimums`). ביורפואית וחומרים
נשארות אחריה, כל אחת עם שאלת מודל משלה (מסלולים/נוכחות; מכסת טווח).

## מקורות

| מקור | מה אומת ממנו |
|---|---|
| עמוד תוכנית תשפ"ז: https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&tcid=8913 | שם התוכנית, מכסה 182, שלושה מקבצים, B.Sc., מסלול ישיר לתואר שני כווריאנט |
| עמוד מערכת/מבנה תשפ"ז: https://m.tau.ac.il/study-program?safa=1&shana=2026&tab=schedule&tcid=8913 | מבנה סעיפים: שנה א'/ב'/ג'/ד' בסמסטרים, קורסי שאר רוח תחת שנה ב' וג', מקבצי בחירה שנים ג'–ד' (תפעול מערכות / ניהול / מערכות מידע) + "שנה ד' — קורס בחירה פקולטי" |
| עמוד קבלה רשמי (מידע נכון ל-11.11.2026): https://go.tau.ac.il/he/engineering/ba/industrial-engineering?v=requirements | תואר ראשון, 4 שנות לימוד, חד-חוגי, סימול `0573` מסלול `0000` |
| עמוד המחלקה: https://engineering.tau.ac.il/Department-of-Industrial-Engineering/BA | קישור לתוכנית החד-חוגית ולידיעון תשפ"ז; שימו לב: הקישור לתוכנית מצביע ל-`tcid=8422` (ראה "לא מאומת") |
| עמוד תוכנית תשפ"ה: https://www.tau.ac.il/study-program?safa=1&shana=2024&tab=assignments&tcid=8422 | מבנה מלא של הקטלוג הקודם: מכסה 184 והפיצול לפי שנים (להמחשת שינוי בלבד) |
| ידיעון תשפ"ב: https://engineering.tau.ac.il/yedion/2021-22/Department-of-Industrial/?tab=2 | תיוג ליבה/העשרה בתוך המקבצים וקורסים לדוגמה (קטלוג ישן — לא לערבב) |
| וריאנט מיוזיק-טק תשפ"ז: https://m.tau.ac.il/study-program?safa=1&shana=2026&tab=generalExplanation&tcid=8808 | וריאנט נפרד (`tcid` אחר, גם 182 ש"ס אבל מבנה אחר) — לא התוכנית הזו |
| ביורפואית תשפ"ז: http://m.tau.ac.il/study-program?safa=1&shana=2026&tab=programStudy&tcid=7623 | מכסה 190, מסלולים, תנאי נוכחות (להשוואה) |
| חומרים תשפ"ז: https://www.tau.ac.il/study-program?safa=1&shana=2026&tab=programStudy&tcid=7843 | מכסה 178–179 והפיצול (להשוואה) |

הערת שיטה: עמודי `study-program` נטענים ב-JS ולא נשלפים כטקסט מלא דרך
הכלים כאן (ניסיון פתיחה החזיר רק כותרת); העובדות אומתו דרך אינדקס החיפוש
על אותם עמודים רשמיים ועמוד המחלקה שנקרא במלואו. לכן רמת האימות כאן היא
"מבנה ומכסה", לא טקסט מלא — בדיוק כמו שלב ה-CS הראשון לפני ה-PDF.

## זהות התוכנית

- שם: תוכנית חד-חוגית בהנדסת תעשייה וניהול, הפקולטה להנדסה.
- תואר מוענק: B.Sc. בהנדסת תעשייה וניהול (עמוד תשפ"ז).
- משך: 4 שנים / 8 סמסטרים, חד-חוגי; סימול קבלה `0573`, מסלול `0000`.
- `tcid=8913` עם `shana=2026` (תשפ"ז) בעמודי התוכנית באינדקס; ברישום
  Syllo הקיים `sourceYear` הוא קוד ה-`shana`, ו-ME/EE/CS מסומנים `_2027`
  עם `sourceYear=2026` — כלומר תשפ"ז, אותו יישור.
- וריאנטים נפרדים שאינם התוכנית הזו: מקבץ מוזיקה וטכנולוגיה (`tcid=8808`),
  תוכנית ישירה לתואר שני (מצטיינים, מהשנה השלישית, קורסי תואר שני מהשנה
  הרביעית במקום חלק מקורסי התואר הראשון).

## מכסה ומבנה (תשפ"ז, מאומת ברמת מבנה)

- מכסת שעות לתואר: **182 שעות לימוד** (ש"ס). מספר יחיד — נכנס ישירות
  ל-`total_required_credits: 182.0` (השדה הוא `float`, אז גם חצאי שעות
  בקורסים בודדים נתמכים).
- החל מהשנה השלישית בוחרים קורסים ממקבצי הבחירה. שלושה מקבצי התמחות:
  **תפעול מערכות, ניהול, מערכות מידע** — ובנוסף סעיף "שנה ד' — קורס בחירה
  פקולטי".
- קורסי שאר רוח מופיעים כסעיף תחת שנה ב' ותחת שנה ג' במבנה התוכנית.
- פרויקט מסכם בתעשייה בשנה הרביעית; מעבדות (הנדסת שיטות וארגונומיה,
  ייצור משולב מחשב, ניהול משאבי המפעל) וקורס הנדסת שיטות בשנה השנייה.

## שינוי מבנה בין קטלוגים (אזהרה)

המכסה והכללים זזו בין קטלוגים, ולכן אסור לערבב:

- תשפ"ה (`tcid=8422`, `shana=2024`): מכסה **184** = שנה א' 47.5 + ב' 45.5
  + ג' 39 + ד' 22 + מקבצי בחירה 24 + שאר רוח 6 (נסגר חשבונית: 184 ✓).
- ידיעונים ישנים יותר: 191 שעות עם 158 חובה ו-27 מקבצים (לפחות 15 ליבה;
  בגרסה אחרת לפחות 8/8/5 לכל מקבץ), וגרסה עם 190 = 154 חובה + 30 מקבצים
  (לפחות 8 מכל מקבץ + 6 חופשי) + 6 העשרה שלא נספרות למכסה.
- בתוך המקבצים קורסים מתויגים **ליבה** או **העשרה** (ידיעון תשפ"ב), עם
  סמסטר מומלץ מהסוג 5/7 או 6/8 וקדמים מפורשים.

כלומר מינימומי המקבצים של תשפ"ז **אינם** נגזרים מהקטלוגים הישנים — הם
הפער המרכזי שצריך לאמת מהטקסט המלא של תשפ"ז לפני בניית spec.

## התאמה לצ'קליסט הגנרי (`docs/program-onboarding.md`)

| סעיף בצ'קליסט | מצב לתעשייה וניהול |
|---|---|
| רג'יסטרי (זהות/סטטוס/מקור) | מוכן כנתונים: `industrial_engineering_2027`, `sourceYear=2026`, `tcid` לאימות סופי (8913 מול 8422) |
| מכסה/אורך/מדיניות קטלוג | 182 ש"ס, 4 שנים — זהה בצורה ל-ME (185) ול-EE (179); מדיניות שנת קטלוג לא אומתה לתוכנית זו |
| חובה + לוח סמסטרים | מבנה שנים/סמסטרים קיים בעמוד; רשימת חובה מלאה טרם חולצה |
| קטגוריות ומינימומים | שלושת המקבצים + בחירה פקולטית = קטגוריות; המינימומים (ש"ס/קורסים, ליבה מול העשרה) לא מאומתים לתשפ"ז. אם הכלל הוא "לפחות X מכל מקבץ + השלמה חופשית", זה בדיוק `min_credits` לכל קטגוריה + `group_minimums` על קבוצת המקבצים — בלי קוד חדש |
| שאר רוח | אותה פקולטה כמו ME/EE, שהקטלוג המאומת שלהן כבר ב-spec של EE (3 קורסים, 6 ש"ס, `needs_review: false`); אבל אסור להניח זהות — יש לאמת שהרשימה והמכסה חלות גם על תעשייה וניהול לפני שימוש חוזר |
| כללי קורסים (`course_rules`) | טרם נקראו מהתקנון; צפויים כללי פקולטה משותפים (אנגלית, שאר רוח) כמו EE. תיוג ליבה/העשרה בתוך מקבץ עלול לדרוש קטגוריות-משנה או כלל — יתברר מהטקסט |
| קדמים/שקילויות | קדמים מפורשים בידיעון הישן (כולל "במקביל"); facts טרם נשלפו |
| תחומי עניין ל-AI (`capabilities`) | **פער גנרי אמיתי:** ב-`ACADEMIC_FOCUS_AREAS` אין תחומי תעשייה (תפעול/לוגיסטיקה, ניהול, מערכות מידע/נתונים). חלק מהקורסים יתאימו ל-`ml_ai`/`probability_statistics`/`manufacturing` הקיימים, אבל רישום כן דורש הוספת תחומים לאונטולוגיה — שינוי קוד גנרי חד-פעמי, לא קוד-לתוכנית |
| evidence/coverage, שער live | כמו CS: תלוי ב-GraphQL של tochniot ובקריאת תקנון הפקולטה; שום דבר לא נפתח לפני שער |

## לא מאומת (טרם נבדק — לא להסיק)

1. **איזה `tcid` תקף לתשפ"ז:** אינדקס החיפוש מציג `8913` עם `shana=2026`
   ומכסה 182, אבל עמוד המחלקה מקשר ל-`tcid=8422` (הקטלוג של תשפ"ה, מכסה
   184). ייתכן שהתוכנית נבנתה מחדש עם `tcid` חדש, וייתכן שקישור המחלקה
   מיושן. חובה לאמת מול tochniot לפני רישום כלשהו — לא לבחור בניחוש.
2. פיצול 182 לפי שנים/קטגוריות בתשפ"ז, ומינימומי המקבצים (כולל האם
   נותרה דרישת ליבה בתוך מקבץ, ומה מעמד קורסי ההעשרה במכסה).
3. רשימות מלאות: חובה לפי סמסטר, קורסי כל מקבץ, בחירה פקולטית, שאר רוח —
   וסמסטרי ההיצע, השעות וההערכה של כל קורס.
4. האם מכסת שאר הרוח היא 6 ש"ס / 3 קורסים כמו ME/EE, והאם אותה רשימה.
5. כללי תקנון: אנגלית, שערי מעבר בין שנים, מדיניות שנת קטלוג, פרויקט
   מסכם (חובה? שעות? סמסטרים?).
6. גודל מחזור/ביקוש — לא נבדק; הסדר נשען על מפת הדרכים, לא על נתון ביקוש.

## צעדים הבאים המדויקים (בסדר)

1. אימות `tcid` וטקסט מלא של תשפ"ז דרך tochniot (GraphQL/PDF ידיעון),
   כולל פיצול המכסה ומינימומי המקבצים. אם GraphQL עדיין תקוע כמו ב-CS —
   לתעד כ-gap, לא לעקוף עם נתוני קטלוג ישן.
2. קריאת תקנון הפקולטה להנדסה (אותו מסמך שמשמש את ME/EE) ומיפוי כללים.
3. `degree.py init` ל-draft + מילוי spec ממקורות רשמיים בלבד, עם
   `known_gaps` לכל מה שלא נקרא; שאר רוח רק אחרי אימות רשימה לתוכנית זו.
4. הוספת תחומי עניין לתעשייה לאונטולוגיה (PR גנרי נפרד) או רישום
   `capabilities` חלקי וכן עד אז.
5. `degree.py evidence`/`refresh`/`onboarding`/`check --offline`, טסטי
   שער live על ה-draft כמו EE/CS, ורק אז דיון על פתיחה — לא במסמך זה.

## החלטות שצריך ממתן

1. **אישור המועמד והקטלוג:** תעשייה וניהול חד-חוגי תשפ"ז כתואר הבא
   (המלצה: כן, מהנימוקים למעלה), לפני שמשקיעים בחילוץ מלא.
2. **וריאנטים:** להתחיל מהחד-חוגי הרגיל בלבד, בלי מיוזיק-טק ובלי מסלול
   ישיר לתואר שני (המלצה: כן, כמו ההחלטה ב-CS).
3. **תחומי עניין:** לאשר הוספת תחומי תפעול/ניהול/מערכות-מידע לאונטולוגיה
   כשהתוכנית תירשם, או להשאיר capabilities חלקיים עד אז.

## עדכון 2026-12-27 (ג'): רישום draft + evidence/coverage מופה במלואו

התוכנית נרשמה כ-draft כנתונים בלבד (PR #252, `tcid=8913` אומת חי מול
tochniot: 182 = 152 חובה + 24 מקבצים, לפחות 15 ליבה, +6 שאר רוח;
`tcid=8422` מיושן לתשפ"ז). ה-evidence שנאסף ב-`degree.py init`
(633 פריטים) שוחזר offline מהקאש ונשמר, וה-coverage מופה במלואו כמו
ME/EE/CS: **633/633** (270 `mapped_to`, 363 `not_planning_rule` מנומק),
`check_coverage` עובר ו-`degree.py todo` מחזיר 0 unaccounted.
364 משפטי תקנון הפקולטה (`pdf:*`) הם אותו `Terms_BA.pdf` בדיוק כמו EE
(אותו hash, טקסט זהה משפט-משפט) וסווגו כמו ב-EE; פריטי התוכנית מופו
למכסה, לקטגוריות, ל-`general_requirement`, לכללים החדשים, או ל-known_gaps
הנעוצים — רשימות החובה/המקבצים וה-facts טרם ב-spec, ולכן הם ממופים
לפערים ולא לבתים מומצאים.

מה שהמיפוי חשף ולא היה ב-spec:

- `catalog_year_policy=start_year` אומת ממשפטי תקנון הפקולטה עצמו
  (לא הועתק מ-EE/CS), ו-7 כללי פקולטה מהתקנון נרשמו `enforced_by=none`
  (עומס מינימלי 75%, משך 8 סמסטרים + הארכה, קדם לפני/במקביל, שער מעבר
  שנה, מקסימום 2 קורסי תואר שני בסמסטר, קדם מותנה מילואים/הורות).
- כלל תוכנית: 0571-4126 ו-0571-4152 נלמדים במקביל זה לזה, חצי מחזור
  בסמסטר 5 וחצי בסמסטר 6 (`concurrent-0571-4126-0571-4152`, none).
- קורס הבחירה הפקולטי "ננו לווינים" (3 ש"ס, שנה ד', ראיון קבלה, יורד
  ממכסת המקבצים; בלי קוד קורס בעץ) נרשם ככלל `year_restriction`, none.
- אין דרישת אנגלית בשום מקום ב-evidence שנאסף (טקסט התוכנית שמציין אותה
  ב-EE/CS לא מציין אותה כאן, והתקנון לא מזכיר אנגלית) — לא נרשם כלל
  `language_requirement` בהעתקה; נפתח gap
  `english-requirement-not-in-evidence` לאימות לפני publish.
- ה-gap `evidence-coverage-not-committed` נסגר ונמחק; onboarding נשאר
  4/10 בכנות (evidence עובר, rules נכשל על 9 כללים none).

מה עדיין חוסם IE live: רשימת חובה 152 + facts רשמיים, מינימומי מקבצים
ותיוג ליבה/העשרה ומאגרי קורסים, קטלוג שאר רוח מאומת, קדמים, boards,
והחלטת מתן על תחומי IE באונטולוגיה. 64 פריטי IMS `not_fetched` (איסוף
offline). IE נשאר draft, אין שינוי נראה באתר, ME/EE/CS לא השתנו.

## עדכון 2026-12-27 (ד'): חובה + מקבצים + facts מופו כנתונים

- **חובה:** 38 קורסים ייחודיים לפי שנה/סמסטר מרשימות `tcid=8913` ב-evidence
  (0571-4126/0571-4152 בסמסטר either של שנה ג', חצי מחזור בכל סמסטר).
  אי-עקביות מקור מתועדת ב-gap: הטקסט והסעיפים אומרים 152 ש"ס, הרשימות
  הייחודיות מסתכמות ב-154 שעות שבועיות / 144 משוקלל (המשוקלל תואם את
  סכומי השנים 51+47+33+13). לא תוקן נתון כדי לסגור חשבונית.
- **מקבצים:** מאגרי שלושת המקבצים (8/9/9) עם `group=clusters`, ועוד שתי
  קטגוריות גנריות: `elective_clusters` עם `min_credits=24` על כל 26
  הקורסים, ו-`elective_clusters_core` עם `min_credits=15` על 10 קורסי
  הליבה המתויגים במקור (תפעול: 4153/4164/4185/4193; ניהול: 4138/4811;
  מערכות מידע: 4160/4166/4172/4190). המינימום המקונן (15 בתוך 24)
  נספר כפול ב-`check_totals` (144+24+15+6=189>182) — פער גנרי מתועד
  ב-gap, הנתון לא הוחלש כדי לעבור שער. קורס הבחירה הפקולטי "ננו
  לוויינים" (0–3 ש"ס, בלי קוד בעץ) נשאר כלל בלבד, בלי קטגוריה ריקה.
- **facts:** `degree.py refresh --live` ל-64/64 הקורסים המוזכרים
  (tcid 8913 ב-`tau_course_facts_2026.json`): נק"ז/שעות תואמים את
  הרשימות בדיוק, 59 מוצעים, 5 קורסי מקבץ לא ניתנים בתשפ"ז בדיוק כהערות
  הרשימה. 4 קורסי חובה שנה ב' במערכת השעות בסמסטר הפוך למבנה התוכנית
  (2804/3802 מבנה א' מערכת ב'; 2119/3137 מבנה ב' מערכת א').
- onboarding: 4/10 → 6/10 (mandatory + categories עוברים). IE נשאר
  draft, אין boards/publicPlanner, אין שינוי נראה באתר, ME לא נגע.
  עדיין חוסם live: שאר רוח מאומת, קדמים/הערכה, boards, 9 כללי none,
  פער totals המקונן, והחלטת מתן על תחומי IE באונטולוגיה.

## עדכון 2026-12-27 (ה'): שאר רוח + קדמים + boards + totals מקונן

- **שאר רוח מאומת לתוכנית:** עץ התוכנית (`rama` 19–22) קובע 6 ש"ס שאר רוח
  (מומלץ משנה ב', 4+2, נכלל בשעות ובממוצע; מיוזיק-טק פטורים — וריאנט נפרד).
  העמוד הרשמי של תוכנית שאר רוח (humanities.tau.ac.il/shar_ruach/about, נקרא
  2026-12-27) קובע שהתוכנית מיועדת לפקולטות הנדסה/מדעים מדויקים/מדעי החיים
  וכל תלמיד בהן לומד 6 ש"ס, כל קורס 2 ש"ס. לכן `min_courses=3`,
  `needs_review=false`, והמאגר הוא הקטלוג המאומת של הפקולטה
  (`data/general_courses_shaar_ruach.json`, 88 קורסים) — אותו קטלוג כמו
  ME/EE, כעת מאומת לתוכנית הנדסה זו מהמקור הרשמי, לא מועתק בהנחה.
- **קדמים מהרשם:** `ingest_prerequisites.py` הורחב ללוחות IE ונשלף חי
  מעמודי IMS הרשמיים: 152/152 קורסי היקום עם רשומה (חובה 38/38
  verified/verified_none; מקבצים 20 verified, 1 verified_none, 5
  not_in_catalog בדיוק החמישה שלא ניתנים בתשפ"ז; שאר רוח 88 כמו ME/EE),
  אפס `needs_review`. הרשם רושם את 0571-4126 כקדם-במקביל (corequisite) של
  0571-4152 — אישור בנתונים לכלל הזוג המקביל. הערכה עדיין חסרה: 0/38
  חובה עם נתון הערכה על הלוחות (`assessment-not-mapped`).
- **boards כנתונים גנריים:** `degree.py build --offline` בנה לוח ראשי
  (שנים ג'–ד', 15 חובה, מאגר 26 מקבצים + 88 שאר רוח) ולוח שנים א'–ב'
  (23 חובה), כמו CS, בלי קוד לתוכנית. הקטגוריות והמינימומים (24, ליבה 15
  בתוכם, שאר רוח 3) נישאים ללוח בדיוק. onboarding: 6/10 → 7/10.
- **totals מקונן תוקן גנרית:** `check_totals` סופר כעת מינימום מקונן
  (מאגר שהוא תת-קבוצה של קטגוריה עם מינימום) בתוך המכיל שלו, לא מעליו:
  144 חובה (משוקלל) + 24 מקבצים + 6 שאר רוח = 174 ≤ 182, והשער עובר.
  הפער מול 152 החובה המוצהרים נשאר נעוץ כחוסר-עקביות מקור. חברות מקוננת
  במקבצים הוצהרה `allowed_listed` (26 הקורסים), כמו EE/CS.
- **כללים:** `duration-8-semesters` עבר ל-`enforced_by=board` כמו ME/EE
  (הלוחות מכסים בדיוק 8 סמסטרים). 8 כללים נשארים `none`: שישה כללי
  פקולטה שגם ME משאיר לא-נאכפים, זוג 4126/4152 (יש נתון corequisite, אין
  אוכף אותו-סמסטר; הלוח משבץ אותם בסמסטרים נגדיים), וננו-לוויינים (בלי
  קוד קורס). תחומי עניין IE באונטולוגיה נשארים החלטת מתן — לא הומצאו.
- עדיין חוסם live מול מכנית: הערכה 0/38, ארבעת קורסי שנה ב' במערכת
  בסמסטר הפוך למבנה (mandatory_offered נכשל בדיוק עליהם), אי-עקביות
  152/144, 8 כללי none, אימות אנגלית, ותחומי עניין. IE נשאר draft, אין
  שינוי נראה באתר, ME לא נגע.

## עדכון 2026-12-28: הערכה מסילבוסי IMS רשמיים (33/38)

- **הערכה:** נשלפה חי 2026-12-28 מעמודי הסילבוס הרשמיים של IMS
  (`Syllabus_L`, שנה 2026, קבוצה 01 — ה-`syllabus_url` שב-snapshot ה-facts)
  דרך פרסר הסילבוס הקיים, כמו CS ‏19/19 (#264) ו-EE (#271): ‏33/38 קורסי
  חובה נושאים `syllabus_assessment_he` ב-`tau_course_facts_2026.json`
  ובשני הלוחות (מוקדם 22/23, ראשי 11/15).
- **חמישה בלי נתון, נעוצים exact-set:** ‏0571-2122, 0571-3134, 0571-3802,
  0571-4117, 0571-4152 — טרם פורסם הסילבוס לתשפ"ז (עמוד IMS: "טרם פורסם
  הסילבוס", נבדק 2026-12-28 לקבוצות 01–03). נשארים "הערכה לא ידועה"
  במפורש; לא הומצא נתון משם/סוג קורס ולא הוחלף סילבוס משנה קודמת.
  סוגר אותם: פרסום הסילבוס ב-IMS ואז אותו pipeline.
- IE נשאר draft, אין שינוי נראה באתר החי, מכנית לא נגעה. עדיין חוסם live:
  חמש ההערכות, ארבעת קורסי שנה ב' בסמסטר הפוך למבנה, אי-עקביות 152/144,
  8 כללי `none`, אימות אנגלית, ותחומי עניין IE (החלטת מתן).


## 2026-12-28: verified same-semester draft placement and readiness regression

This is a review-only engineering slice, not live certification. The official
2026/27 program tree in the committed evidence explicitly states on both course
listings that 0571-4126 (computerized manufacturing systems) and 0571-4152 (CIM
lab) are taken together, half the cohort in semester 5 and half in semester 6:
`tau:8913:2026:rama:10:kurs:0571-4126:hearakurs:8c6e1d71ffda` and
`tau:8913:2026:rama:10:kurs:0571-4152:hearakurs:5a76801c4041`, repeated in
rama 11. Both official timetable facts list A and B; IMS prerequisites list
4126 as a corequisite of 4152. The old board split the two courses.

* The generic `same_semester` rule checks that identified placements share a
  single permitted study-semester. Unlike an ordinary corequisite, an earlier
  term is not enough. A split or out-of-window placement fails; missing placement
  evidence needs review. IE's personal cohort allocation remains unknown and
  `cohort_split` is deliberately unmodeled: the rule remains
  `enforced_by: none` and a joined plan still needs review. No waiver.
* The offline builder co-locates flexible mandatory groups only in their
  common permitted offering window; a source disagreement or absent common
  term is warned, never silently converted into an offering. IE now has both
  courses in semester 6 as a provisional least-loaded default (both semesters
  5 and 6 remain available); the semester choice is not an individual cohort
  assignment. All exact course records and catalog facts are unchanged.
* Rebuilt both board artifacts plus the previously missing engineering-only
  semester JSON from committed facts, twice, with identical file hashes.
  Both windows carry local rules as appropriate, and the main board carries
  all nine mapped course rules. No program status change. A test-only isolated
  editable preview reads actual IE repository GET responses, verifies all 26
  professional electives plus 88 humanities across both active windows with
  no early-window placement widening, and confirms production remains 404.
* Real planner validation rejects splitting the paired courses and reports
  unresolved cohort assignment for a structurally joined plan. Atomic pair
  move/edit actions and an explicit cohort intake question are still required
  before a student can safely change their assigned term; no live assistant
  quality claim follows from the deterministic tests.

### Remaining IE release blockers compared with Mechanical

| Area | Verified now | Still needed |
|---|---|---|
| Catalog / degree structure | 38 mandatory, 26 professional electives, 88 humanities; 633/633 evidence items mapped, both windows and engineering-only artifact reproducible | Resolve stated 152 mandatory vs 144 weighted / 154 weekly source mismatch; do not adjust facts to meet quota. |
| Offerings / registration | 64/64 professional/mandatory facts, 59 offered and five explicit not-offered; pair shares both offered terms | Four Year 2 courses (2804/3802 structure A but timetable B; 2119/3137 structure B but timetable A) remain source conflicts; confirm with official 2026/27 source before changing placements. |
| Assessment / prerequisite | All 152 catalog prerequisite records, 33/38 mandatory syllabus assessments | Five unpublished current-year syllabi remain unknown (2122/3134/3802/4117/4152). Freshness/evidence not fully fetched; exact student/course-group/term assessment provenance remains required. |
| Rules / planning | 8-semester board and structural concurrent placement checked, unknown cohort never certified | Eight full rules still unenforced (six faculty-wide, concurrent cohort, nano-satellite elective without official course code). English course requirement not evidenced; IE ontology/topic profiles partial; actual atomic pair move, cohort question, qualification/approval logic and unresolved prereq policy remain. |
| Catalog, weekly timetable, exams, bidding | Actual repository preview regression plus shared timetable/exam/bidding offline fixtures | Verify current official group/exam records on IE-specific preview, no fabricated dates, actual bidding procedure and personal cohort, end-to-end user workflow. |
| AI | Offline real IE model rule validation and existing generic multi-turn clarification contract tests | Real IE-specific conversation/grounding and user-approved plan replay, no paid inference or actual proposal/application used here. |

Keep the degree draft. The objective is the same user experience as ME without
hiding contradictions or declaring the current board complete.

A read-only check of the public IMS course pages for 0571-4126 and 0571-4152 on 2026-12-28 returned HTTP 200 but no readable 2026 course/year or exam links; the official public pages were also unavailable through the search reader. No actual exam date was verified or inferred from that response. The committed program evidence and timetable facts above remain the basis for the pair rule.

## עדכון 2026-12-28 (ב'): דרישת אנגלית אומתה ממקור כלל-אוניברסיטאי

- **היעדר בטקסט התוכנית נשאר נכון:** פריט ה-`hesbernosaf` ב-evidence
  (`tau:8913:2026:body:hesbernosaf:e063fc3661c8`) הוא פירוט מכסה בלבד,
  וב-364 משפטי תקנון הפקולטה (`Terms_BA.pdf`) אין אזכור אנגלית. לכן
  הכלל לא הועתק מטקסט התוכנית של EE (7622).
- **מקור רשמי כלל-אוניברסיטאי (נקרא 2026-12-28):**
  https://humanities.tau.ac.il/node/11983 (ידיעון תשפ"ב, אוניברסיטת
  תל אביב): "החל בשנת הלימודים תשפ"ב נדרשים תלמידי התואר הראשון
  **בכל חוגי הלימוד באוניברסיטה** ללמוד שני קורסים אקדמים בשפה
  האנגלית… היקף כל קורס 2 ש"ס לפחות. תלמיד לא יוכל לסיים את
  לימודיו ללא סיום מטלה זו בהצלחה." IE הוא תואר ראשון חד-חוגי
  בפקולטה להנדסה, ולכן הכלל חל עליו.
- **נרשם כנתונים:** כלל `english-two-courses`
  (`language_requirement`, `min_courses: 2`, `enforced_by: none`)
  ב-spec, עם מסמך זה כ-`source_id` (תקדים CS). ה-gap
  `english-requirement-not-in-evidence` נסגר ונמחק.
- **לא מאומת:** אילו קורסי IE נספרים לשניים — ב-evidence רק ארבע
  הערות קורס אומרות שקורס ניתן באנגלית (0571-2102, 0571-2124,
  0571-4187, 0571-4164), ואין נתון שפת-הוראה לכל קורס, ולכן הכלל
  לא נאכף. IE נשאר draft, אין שינוי נראה באתר.
