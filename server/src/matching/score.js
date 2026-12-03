import { normalize } from '../aiProvider.js';

// Spec v1.1 §4 step 2. A profile signal the seeker lacks is dropped and the
// remaining weights renormalize, so a sparse profile still produces a total
// order (recency alone when the profile is empty).
const WEIGHTS = { skills: 0.55, education: 0.3, barangay: 0.2, position: 0.1, recency: 0.15 };

// Ranked-pool rows carry the raw requirements text; only the Education line
// constrains the education signal.
const EDUCATION_LINE = /^\s*Education:\s*(.*)$/im;

// Job requirement option → required rank. ponytail: 'College Graduate' and
// 'College Level' both map to 5 (education rows carry no graduate flag);
// split them if attainment status is ever recorded. Read reference_data
// sort_order instead if admins gain the ability to add levels.
const REQUIRED_RANKS = {
  'elementary graduate': 1,
  'high school graduate': 2,
  'senior high school graduate': 3,
  'vocational / tesda graduate': 4,
  'college level': 5,
  'college graduate': 5,
  'post-graduate': 6,
};
// Seeker education row level → attained rank. Unknown level → no contribution.
const ATTAINED_RANKS = {
  'elementary': 1,
  'high school': 2,
  'senior high school': 3,
  'vocational': 4,
  'college': 5,
  'post-graduate': 6,
};

// Only the leading candidates need an explanation; the full pool is ordered.
const REASON_POOL = 30;
const MAX_REASON_CHARS = 200;

// Reasons are untrusted text (model output included): control characters are
// dropped before the whitespace normalize. Char-code filter instead of a
// control-char regex keeps eslint's no-control-regex rule honest.
const printable = (text) =>
  Array.from(String(text), (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('');

// The one reason sanitizer: normalize, strip control characters, cap. Exported
// (and reused by the aiMatch route) so the contract is testable without a
// contrived job row.
export const capReason = (text) => normalize(printable(text)).slice(0, MAX_REASON_CHARS).trim();

const words = (text) => normalize(text).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

const uniqueWords = (text) => [...new Set(words(text))];

const uniqueSkills = (skills) => [
  ...new Set((Array.isArray(skills) ? skills : []).map((s) => normalize(s).toLowerCase()).filter(Boolean)),
];

const timeOf = (value) => (value == null ? NaN : new Date(value).getTime());

// Score first, then newest created_at, then id: a total order with no clock.
const compareRanked = (a, b) => {
  if (b.score !== a.score) return b.score - a.score;
  const aTime = Number.isFinite(a.time) ? a.time : -Infinity;
  const bTime = Number.isFinite(b.time) ? b.time : -Infinity;
  if (aTime !== bTime) return aTime < bTime ? 1 : -1;
  const aId = String(a.job.id);
  const bId = String(b.job.id);
  return aId < bId ? -1 : aId > bId ? 1 : 0;
};

export function rankPool(jobs = [], profile = {}) {
  const rows = Array.isArray(jobs) ? jobs : [];
  const seeker = profile || {};

  const skills = uniqueSkills(seeker.skills);
  // 'java' must not match 'javascript'; 'c#' must match 'C# .NET'. Terms are
  // lowercased already, so the haystack is lowercased too.
  const skillMatchers = skills.map((skill) => new RegExp(
    `(^|[^a-z0-9])${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`));
  const barangay = normalize(seeker.barangay_district);
  const positionWords = uniqueWords(seeker.preferred_position);
  const profileField = normalize(seeker.field).toLowerCase();
  // Highest mapped level across the seeker's education rows; 0 when none map.
  const attained = Math.max(
    0,
    ...(Array.isArray(seeker.education)
      ? seeker.education.map((entry) => ATTAINED_RANKS[normalize(entry?.level).toLowerCase()] ?? 0)
      : []),
  );
  const hasProfileSignal =
    skills.length > 0 || barangay !== '' || positionWords.length > 0 || profileField !== '' || attained > 0;

  // ponytail: recency is relative to the pool (no clock read, stays pure). A
  // time-decay score is only needed if absolute freshness starts to matter.
  const times = rows.map((job) => timeOf(job.created_at));
  const dates = times.filter((t) => Number.isFinite(t));
  const oldest = dates.length ? Math.min(...dates) : 0;
  const newest = dates.length ? Math.max(...dates) : 0;

  const ranked = rows.map((job, index) => {
    let points = 0;
    let active = 0;
    const clauses = [];

    if (skills.length) {
      active += WEIGHTS.skills;
      // Structured skills still count. Employers often leave them generic and
      // name the stack in the description/requirements. ponytail: tags stay out
      // (highlights, not skills).
      const listed = new Set(uniqueSkills(job.skills));
      const haystack = normalize([job.title, job.description, job.requirements].join(' ')).toLowerCase();
      const matched = skills.filter((skill, i) => listed.has(skill) || skillMatchers[i].test(haystack)).length;
      points += WEIGHTS.skills * (matched / skills.length);
      if (matched) clauses.push(`Skills match ${matched} of ${skills.length}`);
    }

    // ponytail: free-text education.field ("BS Information Technology") and
    // education_summary are ignored as unreliable — only profile field (the
    // controlled vocabulary) participates. Upgrade: token overlap when
    // profiles are rich enough to matter.
    const fieldUsable = profileField !== '';
    const fieldMet = fieldUsable && normalize(job.field).toLowerCase() === profileField;
    const reqLine = job.requirements == null ? '' : (String(job.requirements).match(EDUCATION_LINE)?.[1] ?? '');
    const required = REQUIRED_RANKS[normalize(reqLine).toLowerCase()] ?? 0;
    const levelUsable = required > 0 && attained > 0;
    const levelMet = levelUsable && attained >= required;
    const educationUsable = (fieldUsable ? 1 : 0) + (levelUsable ? 1 : 0);
    if (educationUsable > 0) {
      active += WEIGHTS.education;
      points += WEIGHTS.education * ((fieldMet + levelMet) / educationUsable);
      if (fieldMet) clauses.push('Education field matches');
      if (levelMet) clauses.push('Meets education requirement');
    }

    if (barangay) {
      active += WEIGHTS.barangay;
      if (normalize(job.location) === barangay) {
        points += WEIGHTS.barangay;
        clauses.push('Same barangay');
      }
    }

    if (positionWords.length) {
      active += WEIGHTS.position;
      const titleWords = new Set(words(job.title));
      const matched = positionWords.filter((word) => titleWords.has(word)).length;
      points += WEIGHTS.position * (matched / positionWords.length);
      if (matched) clauses.push('Title matches your preferred position');
    }

    active += WEIGHTS.recency;
    const time = times[index];
    const recency = Number.isFinite(time) && newest > oldest ? (time - oldest) / (newest - oldest) : 0;
    points += WEIGHTS.recency * recency;

    const fallback = hasProfileSignal ? 'No profile signals matched' : 'Ranked by posting date';
    return {
      job,
      time,
      score: points / active,
      reason: clauses.length ? clauses.join(' · ') : fallback,
    };
  });

  ranked.sort(compareRanked);

  return {
    order: ranked.map((entry) => entry.job.id),
    reasons: ranked.slice(0, REASON_POOL).map((entry) => ({
      jobId: entry.job.id,
      reason: capReason(entry.reason),
    })),
  };
}
