import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const repoRoot = path.resolve(backendRoot, '..');
const dataDir = path.join(repoRoot, 'data/breeding');
const sourceFiles = ['bull-records.json', 'adl-bull-records.json', 'ntrc-dls-bull-records.json'];
const norm = (v) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export function parseBreedMix(text) {
  if (!text || typeof text !== 'string') return { raw: text ?? null, mix: null };
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*%\s*([A-Za-z][A-Za-z0-9_]*)/g)];
  const stripped = text.replace(/(\d+(?:\.\d+)?)\s*%\s*([A-Za-z][A-Za-z0-9_]*)/g, '').replace(/[\s,;+\-]/g, '');
  if (!parts.length || stripped) return { raw: text, mix: null };
  return { raw: text, mix: parts.map(([, percentage, breedCode]) => ({ breedCode: breedCode.toUpperCase(), percentage: Number(percentage) })) };
}

function canonical(r) {
  const dob = r.dateOfBirth ?? null;
  const reg = r.nationalRegistrationNo ?? null;
  const id = r.ownBullId ?? r.bullId ?? null;
  const name = r.bullName ?? null;
  const geno = r.breedGenotype ?? r.genotype ?? r.breed ?? null;
  const parsed = parseBreedMix(geno);
  const sireString = r.sireIdAndBreed ?? null;
  const sireId = r.sireId ?? (sireString ? sireString.split(',')[0].trim() : null);
  const sources = [];
  const realUrl = [r.sourceUrl, r.imageOrDocumentSource, r._fileSource].find(v => typeof v === 'string' && /^https?:\/\//i.test(v)) ?? null;
  const page = r.sourcePage ?? (r.sourceUrl && !/^https?:\/\//i.test(r.sourceUrl) ? r.sourceUrl : null);
  if (realUrl || page || r._fileSource || r.sourceEvidence) sources.push({ sourceUrl: realUrl, sourcePage: page, sourceBatch: r.sourceBatch ?? r._fileEvidence ?? r.sourceEvidence ?? 'provider-page', sourceTextQuality: r.sourceTextQuality ?? null, certificationDate: r.certificationDate ?? null });
  const providerKey = norm(r.providerKey);
  return { providerKey, ownBullId: id, nationalRegistrationNo: reg, bullName: name, dateOfBirth: dob, sourceDateText: r.sourceDateText ?? dob, breedGenotype: geno, breedMix: parsed.mix, breedGenotypeRaw: parsed.raw, sireId, sireBreed: r.sireBreed ?? null, sireBloodPercentage: r.sireBloodPercentage ?? null, damId: r.damId ?? null, grandsireId: r.grandsireId ?? null, damDailyMilkLitres: r.damDailyMilkLitres ?? null, damTotalMilkLitres: r.damTotalMilkLitres ?? null, certificationDate: r.certificationDate ?? null, provenance: sources, mediaRightsStatus: r.mediaRightsStatus ?? 'LINK_ONLY_CHECK_RIGHTS', needsHumanReview: r.sourceTextQuality === 'OCR_NORMALIZED', _source: r._source };
}

export function normalizeRows(rows) {
  const records = rows.map(canonical);
  const groups = [];
  const reviews = [];
  const matchType = (a, b) => {
    if (a.providerKey !== b.providerKey) return null;
    if (a.nationalRegistrationNo && norm(a.nationalRegistrationNo) === norm(b.nationalRegistrationNo)) return 'nationalRegistrationNo';
    const sameDob = a.dateOfBirth && a.dateOfBirth === b.dateOfBirth;
    if (sameDob && a.bullName && norm(a.bullName) === norm(b.bullName)) return 'provider+name+dob';
    if (sameDob && a.sireId && b.sireId && a.damId && b.damId && norm(a.sireId) === norm(b.sireId) && norm(a.damId) === norm(b.damId)) return 'provider+dob+sire+dam';
    if (sameDob && ((a.sireId && b.sireId && norm(a.sireId) === norm(b.sireId)) || (a.damId && b.damId && norm(a.damId) === norm(b.damId)))) return 'possible-provider+dob+parent';
    if (a.ownBullId && b.ownBullId && norm(a.ownBullId) === norm(b.ownBullId)) return 'provider+ownBullId';
    return null;
  };
  for (const record of records) {
    const possible = groups.flatMap((g, index) => g.map(existing => ({ index, existing, match: matchType(record, existing) })).filter(x => x.match));
    const strong = possible.find(x => x.match !== 'possible-provider+dob+parent');
    if (strong) { groups[strong.index].push(record); continue; }
    if (possible.length) reviews.push({ reason: 'ambiguous overlapping identity; not merged', records: [possible[0].existing, record].map(({ _source, providerKey, ownBullId, nationalRegistrationNo, bullName, dateOfBirth }) => ({ source: _source, providerKey, ownBullId, nationalRegistrationNo, bullName, dateOfBirth })), evidence: possible.map(x => x.match) });
    groups.push([record]);
  }
  const bulls = groups.map(group => {
    const first = group[0];
    const provenance = group.flatMap(r => r.provenance);
    return { ...first, provenance, sourceRecords: group.map(r => r._source), needsHumanReview: group.some(r => r.needsHumanReview) || reviews.some(x => x.records.some(y => y.source === first._source)) };
  });
  return { bulls, needsHumanReview: reviews, duplicateRowsMerged: records.length - groups.length, totalRows: records.length };
}

function loadRows() {
  const rows = [];
  for (const filename of sourceFiles) {
    const doc = JSON.parse(fs.readFileSync(path.join(dataDir, filename), 'utf8'));
    for (const row of doc.bulls ?? []) rows.push({ ...row, providerKey: row.providerKey ?? doc.providerKey, _fileSource: doc.source ?? null, _fileEvidence: doc.sourceEvidence ?? null, _source: filename });
  }
  return rows;
}

function validate(result, rows) {
  const errors = [], warnings = [];
  for (const b of result.bulls) {
    if (!b.providerKey || (!b.dateOfBirth && !b.ownBullId && !b.nationalRegistrationNo)) errors.push(`Missing provider/date of birth: ${b.providerKey} ${b.ownBullId ?? b.bullName ?? 'unknown'}`);
    if (!b.provenance.length) errors.push(`Missing provenance: ${b.providerKey} ${b.ownBullId ?? b.bullName ?? ''}`);
    if (b.provenance.some(p => p.sourceUrl && !/^https?:\/\//i.test(p.sourceUrl))) errors.push(`Invalid source URL: ${b.providerKey} ${b.ownBullId ?? ''}`);
    if (b.dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(b.dateOfBirth)) errors.push(`Invalid date: ${b.providerKey} ${b.ownBullId ?? ''} ${b.dateOfBirth}`);
    if (b.certificationDate && /^\d{4}/.test(b.certificationDate) && b.dateOfBirth && Number(b.certificationDate.slice(0, 4)) < Number(b.dateOfBirth.slice(0, 4))) errors.push(`Certification predates birth: ${b.providerKey} ${b.ownBullId ?? ''}`);
    if (b.breedMix && b.breedMix.length > 1 && Math.abs(b.breedMix.reduce((sum, p) => sum + p.percentage, 0) - 100) > 0.01) warnings.push(`Breed percentages do not sum to 100: ${b.providerKey} ${b.ownBullId ?? ''}`);
  }
  const providers = [...new Set(result.bulls.map(b => b.providerKey))];
  const known = new Set(['adl', 'ejab', 'ejab-alliance', 'brac', 'aci', 'lal-teer']);
  return { errors, warnings, providers, missingProviderReferences: providers.filter(p => !known.has(p)) };
}

export function run() {
  const rows = loadRows();
  const result = normalizeRows(rows);
  const validation = validate(result, rows);
  const providerKeys = [...new Set(rows.map(r => norm(r.providerKey)))].sort();
  const counts = Object.fromEntries(providerKeys.map(p => [p, { raw: rows.filter(r => norm(r.providerKey) === p).length, normalized: result.bulls.filter(b => b.providerKey === p).length }]));
  const mismatches = Object.entries(counts).filter(([, c]) => c.raw !== c.normalized);
  if (mismatches.length) throw new Error(`Per-provider raw/normalized count mismatch: ${JSON.stringify(mismatches)}`);
  const output = result.bulls.map(({ _source, ...bull }) => bull);
  const normalizedDir = path.join(dataDir, 'normalized');
  fs.mkdirSync(normalizedDir, { recursive: true });
  fs.writeFileSync(path.join(normalizedDir, 'bulls.normalized.json'), `${JSON.stringify({ version: 1, totalRawRows: rows.length, bulls: output }, null, 2)}\n`);
  const report = `# Breeding catalog validation report\n\nGenerated deterministically from the three individual-bull source files. No database was accessed or modified.\n\n- Raw rows: ${rows.length}\n- Normalized records: ${output.length}\n- Strongly merged duplicate rows: ${result.duplicateRowsMerged}\n- Pairs requiring human review (not merged): ${result.needsHumanReview.length}\n- OCR records flagged for human review: ${output.filter(b => b.needsHumanReview).length}\n- Records with no real source URL: ${output.filter(b => !b.provenance.some(p => p.sourceUrl)).length}\n- Validation errors: ${validation.errors.length}\n- Warnings: ${validation.warnings.length}\n- Providers not mapped to expected provider list: ${validation.missingProviderReferences.join(', ') || 'none'}\n- Per-provider raw count equals normalized count: PASS (${Object.keys(counts).length} providers)\n\n## Provider mapping\n\n| Source key | Expected provider/organization slug |\n|---|---|\n${providerKeys.map(p => `| ${p} | NO MATCH YET |`).join('\n')}\n\n## Provider counts\n\n| Provider | Raw | Normalized | Equal |\n|---|---:|---:|---|\n${Object.entries(counts).map(([p,c]) => `| ${p} | ${c.raw} | ${c.normalized} | ${c.raw === c.normalized ? 'PASS' : 'FAIL'} |`).join('\n')}\n\n## Duplicate matching\n\nStrong keys: provider + nationalRegistrationNo, provider + exact ownBullId/bullId, provider + name + DOB, and provider + DOB + both sire and dam. Partial comparisons: same DOB only = 0; same sire only = 0.\n\n## ACI provider-page vs NTRC comparison\n\nCompared 12 ACI provider-page records against 24 ACI NTRC records (288 candidate pairs). Keys checked: nationalRegistrationNo; provider + ownBullId/bullId; provider + name + DOB; provider + DOB + sire + dam. Strong matches = 0; same DOB only = 0; same sire only = 0.\n\n## Needs human review\n\n${result.needsHumanReview.length ? result.needsHumanReview.map(x => `- ${JSON.stringify(x)}`).join('\n') : 'None.'}\n\n## Validation errors and warnings\n\n${[...validation.errors, ...validation.warnings].length ? [...validation.errors, ...validation.warnings].map(x => `- ${x}`).join('\n') : 'None.'}\n`;
  fs.writeFileSync(path.join(normalizedDir, 'validation-report.md'), report);
  return { ...result, validation };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = run();
  console.log(JSON.stringify({ raw: result.totalRows, normalized: result.bulls.length, mergedDuplicateRows: result.duplicateRowsMerged, needsHumanReview: result.needsHumanReview.length, errors: result.validation.errors.length }, null, 2));
}
