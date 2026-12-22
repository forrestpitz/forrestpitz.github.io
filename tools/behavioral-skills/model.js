export const kinds = {
  baseline: "behavioral-skills-baseline",
  assessment: "behavioral-skills-assessment",
  workspace: "behavioral-skills-workspace"
};

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function object(value, label) {
  requireValue(value && typeof value === "object" && !Array.isArray(value), `${label} must be an object.`);
  return value;
}

function list(value, label) {
  requireValue(Array.isArray(value), `${label} must be a list.`);
  return value;
}

function text(value, label, optional = false) {
  requireValue(typeof value === "string" && (optional || value.trim()), `${label} is required.`);
  return value.trim();
}

function id(value) {
  requireValue(typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,99}$/.test(value) &&
    !Object.hasOwn(Object.prototype, value) && value !== "prototype", "Invalid identifier.");
  return value;
}

function unique(items, label) {
  requireValue(new Set(items).size === items.length, `${label} must be unique.`);
}

export function skillsOf(baseline) {
  return baseline.categories.flatMap(category => category.skills);
}

// Older baselines stored a rating per level; keep the first level reaching each rating.
function startsFromLegacy(levels, expectations, name) {
  const starts = [null, null, null];
  let current = 0;
  for (const level of levels) {
    const value = expectations[level.id];
    if (value !== undefined) {
      requireValue([1, 2, 3].includes(value), `Invalid expectation for ${name}.`);
      current = Math.max(current, value);
    }
    for (let rating = 1; rating <= current; rating++) starts[rating - 1] ??= level.id;
  }
  requireValue(Object.keys(expectations).every(key => levels.some(level => level.id === key)),
    `Invalid expectation for ${name}.`);
  return starts;
}

export function readBaseline(raw) {
  object(raw, "Baseline");
  const labels = list(raw.labels, "Rating labels").map(label => text(label, "Rating label"));
  requireValue(labels.length === 3, "Provide exactly three rating labels.");
  unique(["not yet", ...labels.map(label => label.toLowerCase())], "Rating labels, including Not yet");
  const levels = list(raw.levels, "Levels").map(level => {
    object(level, "Level");
    return { id: id(level.id), name: text(level.name, "Level name") };
  });
  requireValue(levels.length > 0, "Keep at least one level.");
  const levelIds = new Set(levels.map(level => level.id));
  unique(levels.map(level => level.id), "Level IDs");
  unique(levels.map(level => level.name.toLowerCase()), "Level names");

  const categories = list(raw.categories, "Categories").map(category => {
    object(category, "Category");
    return {
      id: id(category.id),
      name: text(category.name, "Category name"),
      skills: list(category.skills, "Skills").map(skill => {
        object(skill, "Skill");
        const name = text(skill.name, "Skill name");
        const descriptions = list(skill.descriptions, "Behavior descriptors")
          .map(description => text(description, `Behavior descriptor for ${name}`, true));
        requireValue(descriptions.length === 3, `Provide three descriptor fields for ${name}.`);
        const starts = skill.starts === undefined && skill.expectations !== undefined
          ? startsFromLegacy(levels, object(skill.expectations, `Expectations for ${name}`), name)
          : list(skill.starts, `Expected levels for ${name}`);
        requireValue(starts.length === 3, `Provide three expected levels for ${name}.`);
        let previous = -1;
        for (const [index, levelId] of starts.entries()) {
          if (levelId === null) continue;
          requireValue(levelIds.has(levelId), `Unknown expected level for ${name}.`);
          const position = levels.findIndex(level => level.id === levelId);
          requireValue(position >= previous,
            `For ${name}, ${labels[index]} cannot be expected at an earlier level than a lower rating.`);
          previous = position;
        }
        return {
          id: id(skill.id), name,
          group: text(skill.group ?? "", `Secondary group for ${name}`, true),
          descriptions, starts
        };
      })
    };
  });
  const baseline = { labels, levels, categories };
  const skills = skillsOf(baseline);
  requireValue(skills.length > 0, "Keep at least one skill in the baseline.");
  unique(categories.map(category => category.id), "Category IDs");
  unique(skills.map(skill => skill.id), "Skill IDs");
  return baseline;
}

export function expectedAt(baseline, skill, levelId) {
  const position = baseline.levels.findIndex(level => level.id === levelId);
  if (position < 0) return null;
  let expectation = null;
  skill.starts.forEach((start, index) => {
    if (start !== null && baseline.levels.findIndex(level => level.id === start) <= position) expectation = index + 1;
  });
  return expectation;
}

export function resultFor(answer, expectation) {
  if (!answer) return null;
  const [rating, standout] = answer;
  if (expectation !== null && rating < expectation) return "gap";
  if ((expectation !== null && rating > expectation) || (standout && rating > 0)) return "strength";
  return null;
}

export async function fingerprint(baseline) {
  const json = JSON.stringify(baseline, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function fileOf(kind, data) {
  return { kind: kinds[kind], version: 1, [kind]: data };
}

export function unwrap(file, kind) {
  object(file, "File");
  requireValue(file.kind === kinds[kind] && file.version === 1, `Choose a version 1 ${kind} file from this tool.`);
  return file[kind];
}

function readRatings(raw) {
  return Object.fromEntries(Object.entries(object(raw, "Ratings")).map(([key, answer]) => {
    requireValue(Array.isArray(answer) && [0, 1, 2, 3].includes(answer[0]) &&
      (answer.length === 1 || (answer.length === 2 && answer[1] === true && answer[0] > 0)), "Invalid skill rating.");
    return [id(key), answer];
  }));
}

export function emptyRecord(name = "") {
  return { name, levelId: "", ratings: {} };
}

function readRecord(raw, baseline, direct = false) {
  object(raw, "Assessment record");
  const name = text(raw.name, "Person name", !direct);
  const levelId = raw.levelId === "" ? "" : id(raw.levelId);
  requireValue(!levelId || baseline.levels.some(level => level.id === levelId), "Unknown local assessment level.");
  const ratings = readRatings(raw.ratings);
  const skillIds = new Set(skillsOf(baseline).map(skill => skill.id));
  requireValue(Object.keys(ratings).every(key => skillIds.has(key)), "Unknown local assessment skill.");
  return { name, levelId, ratings };
}

export function readAssessment(raw) {
  object(raw, "Assessment");
  object(raw.level, "Assessment level");
  requireValue(typeof raw.baseline === "string" && /^[a-f0-9]{64}$/.test(raw.baseline), "Invalid baseline fingerprint.");
  requireValue(typeof raw.date === "string" && /^\d{4}-\d\d-\d\dT/.test(raw.date) &&
    Number.isFinite(Date.parse(raw.date)), "Invalid assessment date.");
  return {
    name: text(raw.name, "Person name"),
    level: { id: id(raw.level.id), name: text(raw.level.name, "Level name") },
    assessor: raw.assessor === "manager" ? "manager" : "self",
    baseline: raw.baseline, date: raw.date, ratings: readRatings(raw.ratings)
  };
}

export const roles = ["manager", "ic"];

export function readWorkspace(raw) {
  object(raw, "Workspace");
  requireValue(raw.role === undefined || raw.role === null || roles.includes(raw.role), "Invalid role.");
  const baseline = readBaseline(raw.baseline);
  const self = readRecord(raw.self, baseline);
  const directs = list(raw.directs, "Direct reports").map(direct => {
    object(direct, "Direct report");
    return {
      id: id(direct.id),
      record: readRecord(direct.record, baseline, true),
      imported: direct.imported === null ? null : readAssessment(direct.imported)
    };
  });
  unique(directs.map(direct => direct.id), "Direct report IDs");
  return { role: raw.role ?? null, baseline, self, directs };
}

export function reconcileRecord(record, baseline, reset = false) {
  if (reset) return emptyRecord(record.name);
  return {
    name: record.name,
    levelId: baseline.levels.some(level => level.id === record.levelId) ? record.levelId : "",
    ratings: Object.fromEntries(skillsOf(baseline)
      .filter(skill => Object.hasOwn(record.ratings, skill.id))
      .map(skill => [skill.id, record.ratings[skill.id]]))
  };
}
