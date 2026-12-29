/**
 * Bijoy (SutonnyMJ family) text to Unicode.
 *
 * A Bijoy PDF stores ordinary Latin codes and the font draws Bangla shapes on top of them: what the
 * page shows as `দিনদিন` is stored as `w`bw`b`. Only text set in a font of the SutonnyMJ family is
 * Bijoy text; Calibri and Times New Roman in the same file are real Unicode/English and must not be
 * touched. Conversion is delegated to `@kovapdf/bijoy-unicode` (MIT, pinned 1.0.1), which also reports
 * characters it cannot convert; those are listed for staff and never guessed.
 */
import { convertWithReport, isBijoyFont } from '@kovapdf/bijoy-unicode';

/** SutonnyMJ, SutonnyOMJ, AnandaMJ, ...: the family's PDF names carry `MJ`. Subset prefix is ignored. */
export function isBijoyFontName(name: string | null | undefined): boolean {
  if (!name) return false;
  const bare = name.replace(/^[A-Z]{6}\+/, '').replace(/#20/g, ' ');
  return isBijoyFont(bare) || /(sutonny|bijoy|ananda)mj/i.test(bare) || /\bMJ\b/i.test(bare);
}

export interface ConvertedText { text: string; unknown: string[] }

/** One run of Bijoy text. English words mixed into Bangla are kept as they are. */
export function convertBijoy(text: string): ConvertedText {
  if (!text) return { text, unknown: [] };
  const report = convertWithReport(text, 'bijoy-to-unicode', { keepEnglish: true });
  return { text: report.text, unknown: report.unknown ?? [] };
}

/**
 * Converts the runs that are Bijoy. A run keeps its own text when its font is not in the family, so a
 * mixed page (SutonnyMJ + Calibri + Times New Roman) comes out right.
 */
export function convertRuns(runs: ReadonlyArray<{ text: string; fontName: string | null }>): {
  text: string;
  unknown: string[];
  convertedAny: boolean;
} {
  const unknown: string[] = [];
  let convertedAny = false;
  const parts = runs.map((run) => {
    if (!isBijoyFontName(run.fontName)) return run.text;
    const out = convertBijoy(run.text);
    unknown.push(...out.unknown);
    if (out.text !== run.text) convertedAny = true;
    return out.text;
  });
  return { text: parts.join(''), unknown: [...new Set(unknown)], convertedAny };
}

/** Bengali digits from ASCII digits, for page numbers printed in the page text. */
const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
export const toBengaliDigits = (input: string | number): string =>
  String(input).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)] ?? d);
export const fromBengaliDigits = (input: string): string =>
  input.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
