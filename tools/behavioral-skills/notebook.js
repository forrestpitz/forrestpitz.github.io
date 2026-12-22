import {
  emptyRecord, expectedAt, fileOf, fingerprint, readAssessment, readBaseline,
  readWorkspace, reconcileRecord, resultFor, skillsOf, unwrap
} from "./model.js";

const storageKey = "ic.behavioral-skills.v1";
const root = document.querySelector("#skills-app");
const nav = root.querySelector(".as-nav");
const panel = root.querySelector(".as-panel");
const status = root.querySelector(".as-status");
const sections = { self: "Self-assessment", results: "Results", team: "Direct reports", baseline: "Baseline", files: "Files" };
let saved;
let workspace;
let section = "self";
let directId;
let teamView = "rating";
let draft;
let draftDirty = false;
let picker;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== false && value != null) node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter(child => child != null));
  return node;
}

const p = (message, className) => el("p", { class: className }, message);
const small = message => p(message, "as-note");
const actions = (...children) => el("div", { class: "as-actions" }, children);
const heading = (title, description) => [
  el("h2", { id: "as-panel-title", tabindex: "-1" }, title),
  description ? p(description) : null
].filter(Boolean);

function tell(message, error = false) {
  status.textContent = message;
  status.classList.toggle("as-error", error);
}

function report(error) {
  tell(error.message, true);
}

function button(label, run, attrs = {}) {
  const control = el("button", { type: "button", ...attrs }, label);
  control.addEventListener("click", async () => {
    try {
      await run();
    } catch (error) {
      report(error);
    }
  });
  return control;
}

function field(label, control) {
  return el("label", { class: "as-field" }, el("span", {}, label), control);
}

function input(value, update, { multiline = false, ...attrs } = {}) {
  const node = el(multiline ? "textarea" : "input", multiline ? { rows: 2, ...attrs } : { type: "text", ...attrs });
  node.value = value;
  node.addEventListener("input", () => update(node.value));
  return node;
}

function select(options, value, update, attrs = {}) {
  const node = el("select", attrs, options.map(([key, label]) => el("option", { value: key }, label)));
  node.value = value;
  node.addEventListener("change", () => {
    try {
      update(node.value);
      value = node.value;
    } catch (error) {
      node.value = value;
      report(error);
    }
  });
  return node;
}

function choices(baseline) {
  return baseline.labels.map((label, index) => [index + 1, label]);
}

const ratingName = rating => rating == null ? "Unanswered" : rating === 0 ? "Not yet" : workspace.baseline.labels[rating - 1];
const expectationName = expectation => expectation === null ? "Not expected" : ratingName(expectation);
const currentDirect = () => workspace.directs.find(direct => direct.id === directId);
const newId = () => `item-${crypto.randomUUID()}`;

function persist(next) {
  if (localStorage.getItem(storageKey) !== saved) {
    throw new Error("This notebook changed in another tab. Reload before saving or restoring.");
  }
  const json = JSON.stringify(fileOf("workspace", next));
  try {
    localStorage.setItem(storageKey, json);
  } catch (error) {
    throw new Error(`The browser could not save your notebook: ${error.message}`);
  }
  saved = json;
  workspace = next;
}

function change(update) {
  const copy = structuredClone(workspace);
  update(copy);
  persist(copy);
  tell("Saved in this browser.");
}

function changeRecord(id, update) {
  change(next => update(id ? next.directs.find(direct => direct.id === id).record : next.self));
  refreshProgress(id);
}

function progressBar(record, id) {
  const meter = el("progress", { max: 1, value: 0, "aria-label": "Skills answered" });
  const label = el("span", { class: "as-progress-label" });
  const node = el("div", { class: "as-progress" }, label, meter);
  node.update = current => {
    const shown = shownSkills(current, id);
    const total = shown.length;
    const answered = shown.filter(skill => current.ratings[skill.id]).length;
    meter.max = total;
    meter.value = answered;
    label.textContent = `${answered} of ${total} skills answered`;
  };
  node.update(record);
  return node;
}

function refreshProgress(id) {
  panel.querySelector(".as-progress")?.update(id ? currentDirect().record : workspace.self);
}

function download(kind, data, name) {
  const blob = new Blob([JSON.stringify(fileOf(kind, data))], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = el("a", { href: url, download: `${name}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  tell(`Exported ${name}.json.`);
}

function chooseFile(kind, consume) {
  if (!picker) {
    picker = el("input", { type: "file", accept: ".json,application/json", hidden: true });
    root.append(picker);
  }
  picker.value = "";
  picker.onchange = async () => {
    const [file] = picker.files;
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("Choose a JSON file no larger than 5 MB.");
      let parsed;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error("Could not read the file as JSON. Choose an unmodified export from this tool.");
      }
      await consume(unwrap(parsed, kind));
    } catch (error) {
      report(error);
    }
  };
  picker.click();
}

function navigate(next) {
  if (next === section) return;
  if (draftDirty && !window.confirm("Discard your unsaved baseline edits?")) return;
  draft = null;
  draftDirty = false;
  section = next;
  tell("");
  render(true);
}

const managerOnly = new Set(["team", "baseline"]);
const isManager = () => workspace.role === "manager";

const guideKey = "ic.behavioral-skills.guide";
let guideStep = 0;

function guideDone(role) {
  try {
    return JSON.parse(localStorage.getItem(guideKey) ?? "{}")[role] === true;
  } catch {
    return false;
  }
}

function setGuideDone(role, done) {
  let state = {};
  try {
    state = JSON.parse(localStorage.getItem(guideKey) ?? "{}") ?? {};
  } catch {}
  state[role] = done;
  localStorage.setItem(guideKey, JSON.stringify(state));
}

const guides = {
  manager: [
    {
      title: "How this works for a manager",
      body: ["This notebook helps your team see two things: the strengths each person should build from, and the skills that sit below the bar for their level.",
        "Everything is rated on observed behavior, so conversations rest on examples rather than impressions."]
    },
    {
      title: "Step 1: Set the baseline",
      body: ["Start by naming your levels. Then, for each skill, choose the first level at which someone should be Learning, Practicing, and Proficient. Proficient means meeting the bar your organization needs, not being the best.",
        "Export the baseline and give it to your team so everyone rates against the same expectations."],
      action: ["Open the baseline", () => go("baseline")]
    },
    {
      title: "Step 2: Assess",
      body: ["Fill out your own assessment; the exercise is useful at any level. Then add each direct report and record what you have observed of their skills.",
        "Each assessment shows only the skills expected at the person’s current level."],
      action: ["Add a direct report", () => go("team")]
    },
    {
      title: "Step 3: Compare and talk",
      body: ["Ask each direct to export their self-assessment and send you the file. Import it on their page to see both views side by side.",
        "Where you disagree, ask for examples: they may have strengths you haven’t seen, or be underrating ones you have."],
      action: ["Begin with your own assessment", () => go("self")]
    }
  ],
  ic: [
    {
      title: "Why fill this out",
      body: ["This is a chance to reflect on how you work, and to prepare for a conversation with your leadership about where you can grow and which strengths to lean on to be most successful.",
        "Proficient means meeting the bar your organization needs, not being the best. Most people are building toward it in some skills and well past it in others."]
    },
    {
      title: "Step 1: Get your baseline",
      body: ["Your manager should walk you through this process and give you a baseline file with your team’s levels and expectations. Import it under Files.",
        "No file yet? The example baseline already loaded works for practice."],
      action: ["Import a baseline", () => go("files")]
    },
    {
      title: "Step 2: Assess yourself",
      body: ["Choose your current level; you will see only the skills expected there. Rate each one by what you consistently do, and mark the few where you stand out."],
      action: ["Start your assessment", () => go("self")]
    },
    {
      title: "Step 3: Share it",
      body: ["Review your results, then export your self-assessment and send the file to your manager before you talk.",
        "Your entries stay in this browser until you export them."],
      action: ["Start your assessment", () => go("self")]
    }
  ]
};

function go(next) {
  setGuideDone(workspace.role, true);
  guideStep = 0;
  section = next;
  tell("");
  render(true);
}

function guideView() {
  const steps = guides[workspace.role];
  const step = steps[guideStep];
  const last = guideStep === steps.length - 1;
  return [
    el("p", { class: "as-guide-count" }, `${guideStep + 1} of ${steps.length}`),
    el("h2", { id: "as-panel-title", tabindex: "-1" }, step.title),
    ...step.body.map(text => p(text)),
    el("ol", { class: "as-guide-steps", "aria-label": "Walkthrough steps" }, steps.map((item, index) =>
      el("li", { "aria-current": index === guideStep ? "step" : null, class: index < guideStep ? "as-guide-done" : null }, item.title))),
    actions(
      guideStep ? button("Back", () => { guideStep -= 1; render(true); }) : null,
      last ? null : button("Next", () => { guideStep += 1; render(true); }),
      step.action && (last || guideStep > 0) ? button(step.action[0], step.action[1]) : null,
      button("Skip the walkthrough", () => go(section)))
  ];
}

function roleChoice() {
  const pick = role => {
    change(next => { next.role = role; });
    if (role !== "manager" && managerOnly.has(section)) section = "self";
    guideStep = 0;
    render(true);
    tell("");
  };
  return [
    button("I am a manager", () => pick("manager"), { "aria-pressed": workspace.role === "manager" ? "true" : "false" }),
    button("I am an individual contributor", () => pick("ic"), { "aria-pressed": workspace.role === "ic" ? "true" : "false" })
  ];
}

function roleView() {
  return [
    ...heading("Before you begin", "Are you using this notebook as a manager or as an individual contributor? You can change this later under Files."),
    small("Managers can edit the baseline, keep assessments for direct reports, and compare them with self-assessments. Individual contributors load the baseline from their manager, assess themselves, and export the result."),
    actions(...roleChoice())
  ];
}

function render(focus = false) {
  if (!workspace.role) {
    nav.hidden = true;
    panel.replaceChildren(...roleView());
    if (focus) panel.querySelector("h2").focus();
    return;
  }
  if (!isManager() && managerOnly.has(section)) section = "self";
  if (!guideDone(workspace.role)) {
    nav.hidden = true;
    panel.replaceChildren(...guideView());
    if (focus) panel.querySelector("h2").focus();
    return;
  }
  nav.hidden = false;
  nav.replaceChildren(...Object.entries(sections).filter(([key]) => isManager() || !managerOnly.has(key)).map(([key, label]) =>
    button(label, () => navigate(key), { "aria-current": key === section ? "page" : null })));
  const views = { self: selfView, results: resultsView, team: directView, baseline: baselineView, files: filesView };
  panel.replaceChildren(...views[section]());
  if (focus) panel.querySelector("h2").focus();
}

// Direct-report assessments show only skills expected at the chosen level; self-assessments show every skill.
function shownSkills(record, direct) {
  const { baseline } = workspace;
  if (!direct) return skillsOf(baseline);
  return record.levelId ? skillsOf(baseline).filter(skill => expectedAt(baseline, skill, record.levelId) !== null) : [];
}

function levelControl(record, id) {
  const { levels } = workspace.baseline;
  const control = select([["", "Choose a level"], ...levels.map(level => [level.id, level.name])], record.levelId, levelId => {
    changeRecord(id, target => { target.levelId = levelId; });
    if (!id) return;
    render();
    panel.querySelector(".as-level-picker")?.focus();
  }, { class: "as-level-picker" });
  return field("Current level", control);
}

function nameControl(record, id) {
  const control = el("input", { type: "text", autocomplete: id ? "off" : "name", maxlength: 120 });
  control.value = record.name;
  control.addEventListener("change", () => {
    try {
      const name = control.value.trim();
      if (id && !name) throw new Error("A direct report needs a name.");
      changeRecord(id, target => { target.name = name; });
      control.value = name;
      if (id) {
        panel.querySelector(".as-direct-picker").selectedOptions[0].textContent = name;
        panel.querySelector(".as-direct-name").textContent = name;
      }
    } catch (error) {
      control.value = (id ? currentDirect().record : workspace.self).name;
      report(error);
    }
  });
  return field(id ? "Direct report name" : "Your name", control);
}

function skillGroups(category) {
  const groups = new Map();
  for (const skill of category.skills) {
    if (!groups.has(skill.group)) groups.set(skill.group, []);
    groups.get(skill.group).push(skill);
  }
  return [...groups];
}

function ratingCard(skill, record, id) {
  const answer = record.ratings[skill.id];
  const standout = el("input", { type: "checkbox", disabled: !answer?.[0] });
  standout.checked = answer?.[1] === true;
  const getAnswer = target => target.ratings[skill.id];
  const notYet = !id || answer?.[0] === 0 ? [[0, "Not yet"]] : [];
  const options = [["", "Unanswered"], ...notYet, ...choices(workspace.baseline)];
  const rating = select(options, answer?.[0] ?? "", value => {
    changeRecord(id, target => {
      if (value === "") delete target.ratings[skill.id];
      else target.ratings[skill.id] = Number(value) && getAnswer(target)?.[1] ? [Number(value), true] : [Number(value)];
    });
    standout.disabled = value === "" || value === "0";
    if (standout.disabled) standout.checked = false;
  });
  standout.addEventListener("change", () => {
    try {
      changeRecord(id, target => {
        const [value] = getAnswer(target);
        target.ratings[skill.id] = standout.checked ? [value, true] : [value];
      });
    } catch (error) {
      standout.checked = !standout.checked;
      report(error);
    }
  });
  const descriptors = workspace.baseline.labels.flatMap((label, index) => skill.descriptions[index]
    ? [el("dt", {}, label), el("dd", {}, skill.descriptions[index])] : []);
  return el("fieldset", { class: "as-skill" }, el("legend", {}, skill.name),
    descriptors.length ? el("dl", { class: "as-descriptors" }, descriptors) : null,
    el("div", { class: "as-rating" }, field("Rating", rating),
      el("label", { class: "as-check" }, standout, "Standout strength")));
}

function questionnaire(record, id) {
  const shown = new Set(shownSkills(record, id).map(skill => skill.id));
  const person = el("div", { class: "as-person" }, nameControl(record, id), levelControl(record, id));
  if (id && !record.levelId) {
    return [person, p("Choose their current level to see the skills expected at that level.", "as-next")];
  }
  return [
    person,
    id ? small(`Only the ${shown.size} skills expected at this level are shown. Ratings for other skills are kept if you change the level.`) : null,
    progressBar(record, id),
    ...workspace.baseline.categories
      .map(category => ({ ...category, skills: category.skills.filter(skill => shown.has(skill.id)) }))
      .filter(category => category.skills.length).map((category, categoryIndex) =>
      el("section", { class: "as-category" }, el("h3", {}, category.name),
        skillGroups(category).flatMap(([group, skills], groupIndex) => {
          const cards = skills.map(skill => ratingCard(skill, record, id));
          return group ? [el("details", { class: "as-assessment-group", open: !categoryIndex && !groupIndex },
            el("summary", {}, group, el("span", { class: "as-note" }, ` (${skills.length})`)), cards)] : cards;
        })))
  ];
}

async function exportAssessment() {
  const { self, baseline } = workspace;
  const level = baseline.levels.find(item => item.id === self.levelId);
  const ratings = self.ratings;
  if (!self.name || !level || !Object.keys(ratings).length) {
    throw new Error("Enter your name, select your level, and rate at least one skill before exporting.");
  }
  download("assessment", {
    name: self.name, level: { id: level.id, name: level.name }, ratings,
    baseline: await fingerprint(baseline), date: new Date().toISOString()
  }, "self-assessment");
}

function selfView() {
  return [
    ...heading("Self-assessment", "Rate what you consistently do, not what you intend to do. Choose Not yet only if you have assessed the skill and do not yet meet the first descriptor."),
    actions(button("View results", () => navigate("results")), button("Export self-assessment", exportAssessment)),
    ...questionnaire(workspace.self)
  ];
}

function resultSections(record, direct = false) {
  const { baseline } = workspace;
  const level = baseline.levels.find(item => item.id === record.levelId);
  const skills = shownSkills(record, direct);
  const rows = skills.map(skill => ({
    skill, answer: record.ratings[skill.id], expected: expectedAt(baseline, skill, record.levelId)
  }));
  const rated = rows.filter(row => row.answer).length;
  const lists = [
    ["standout", "Standout strengths", "Skills flagged as standout: distinctive strengths worth leaning into as you grow.",
      row => row.answer[1] && resultFor(row.answer, row.expected) !== "gap"],
    ["strength", "Strengths to build from", "Invest here to build on outcomes you already deliver.",
      row => !row.answer[1] && resultFor(row.answer, row.expected) === "strength", "No above-expectation ratings yet."],
    ["gap", "Below the bar", "Bring these skills up to the expectation for your level.",
      row => resultFor(row.answer, row.expected) === "gap", "No rated skills are below the bar."]
  ];
  return [
    small(`${record.name || "Unnamed assessment"} | ${level?.name ?? "No level selected"} | ${rated} of ${skills.length} rated`),
    !level ? p("Choose a current level in the assessment to see strengths and gaps against expectations.") : null,
    !rated ? p("Rate at least one skill to see results. Unanswered skills do not count as gaps.") : null,
    ...(level && rated ? lists.map(([kind, title, description, test, empty]) => {
      const matches = rows.filter(row => row.answer && test(row));
      if (!matches.length && !empty) return null;
      return el("section", { class: `as-result as-${kind}` }, el("h3", {}, title), p(description),
        matches.length ? el("ul", {}, matches.map(({ skill, answer, expected }) =>
          el("li", {}, el("strong", {}, skill.name),
            ` — ${ratingName(answer[0])}; ${expected === null ? "not expected at this level" : `expected: ${expectationName(expected)}`}.`))) : small(empty));
    }) : [])
  ].filter(Boolean);
}

function resultsView() {
  return [
    ...heading("Results", "Meet the minimum for required skills, then spend your limited time building on your strengths."),
    ...resultSections(workspace.self),
    actions(button("Return to self-assessment", () => navigate("self")), button("Print results", () => window.print()))
  ].filter(Boolean);
}

function addDirect() {
  const form = el("form", { class: "as-add-direct" });
  const name = el("input", { type: "text", required: true, maxlength: 120, autocomplete: "off" });
  form.append(field("New direct report name", name), el("button", { type: "submit" }, "Add direct report"));
  form.addEventListener("submit", event => {
    event.preventDefault();
    try {
      if (!name.value.trim()) throw new Error("Enter a name for the direct report.");
      const id = newId();
      change(next => next.directs.push({ id, record: emptyRecord(name.value.trim()), imported: null }));
      directId = id;
      teamView = "rating";
      render(true);
    } catch (error) {
      report(error);
    }
  });
  return form;
}

async function importDirect(raw, id) {
  const assessment = readAssessment(raw);
  const target = workspace.directs.find(direct => direct.id === id);
  if (!target) throw new Error("That direct report no longer exists.");
  const activeBaseline = workspace.baseline;
  const mismatch = assessment.baseline !== await fingerprint(activeBaseline);
  if (workspace.baseline !== activeBaseline) throw new Error("The baseline changed. Try importing again.");
  const manager = assessment.assessor === "manager";
  const warnings = [];
  if (manager) warnings.push(`This file is a manager’s assessment of ${assessment.name}, not a self-assessment. It will replace your manager assessment of ${target.record.name}.`);
  if (assessment.name.toLowerCase() !== target.record.name.toLowerCase()) {
    warnings.push(`The file is for ${assessment.name}; you selected ${target.record.name}.`);
  }
  if (mismatch) warnings.push("This file uses a different baseline. Only matching skill IDs will be kept.");
  if (!manager && target.imported) warnings.push("This will replace the previous self-assessment for this person.");
  if (warnings.length && !window.confirm(`${warnings.join("\n\n")}\n\nImport anyway?`)) return;
  if (manager) {
    const levelId = activeBaseline.levels.some(level => level.id === assessment.level.id) ? assessment.level.id : "";
    changeRecord(id, record => {
      Object.assign(record, reconcileRecord({ name: record.name, levelId, ratings: assessment.ratings }, activeBaseline));
    });
    tell("Manager assessment imported.");
    directId = id;
    teamView = "rating";
    render(true);
    return;
  }
  change(next => { next.directs.find(direct => direct.id === id).imported = assessment; });
  tell(mismatch ? "Imported with a baseline mismatch. Only matching skill IDs are compared." : "Self-assessment imported.");
  directId = id;
  teamView = "comparison";
  render(true);
}

async function exportDirect(direct) {
  const { record } = direct;
  const level = workspace.baseline.levels.find(item => item.id === record.levelId);
  const ratings = Object.fromEntries(shownSkills(record, true)
    .filter(skill => record.ratings[skill.id]).map(skill => [skill.id, record.ratings[skill.id]]));
  if (!level || !Object.keys(ratings).length) {
    throw new Error(`Select ${record.name}’s level and rate at least one skill before exporting.`);
  }
  const slug = record.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "direct";
  download("assessment", {
    name: record.name, level: { id: level.id, name: level.name }, assessor: "manager", ratings,
    baseline: await fingerprint(workspace.baseline), date: new Date().toISOString()
  }, `manager-assessment-${slug}`);
}

function reviewRow(skill, direct, level) {
  const self = direct.imported?.ratings[skill.id];
  const manager = direct.record.ratings[skill.id];
  const expected = expectedAt(workspace.baseline, skill, level?.id);
  const assessmentCell = answer => {
    const gap = resultFor(answer, expected) === "gap";
    return el("td", { class: gap ? "as-error" : null }, ratingName(answer?.[0]),
      answer?.[1] ? el("span", { class: "as-cell-note" }, "Standout") : null,
      gap ? el("span", { class: "as-cell-note" }, "Below bar") : null);
  };
  const difference = !self || !manager ? "Not compared" : self[0] === manager[0] ? "Agree"
    : self[0] > manager[0] ? "Self rates higher" : "Manager rates higher";
  return el("tr", {}, el("th", { scope: "row" }, skill.name),
    el("td", {}, level ? expectationName(expected) : "No level"),
    assessmentCell(self), assessmentCell(manager),
    el("td", { class: self && manager && self[0] !== manager[0] ? "as-difference" : null }, difference));
}

function table(label, columns, rows, className) {
  return el("div", { class: `as-table ${className ?? ""}`, role: "region", "aria-label": label, tabindex: "0" },
    el("table", { "aria-label": label }, el("thead", {}, el("tr", {},
      columns.map(column => el("th", { scope: "col" }, column)))), el("tbody", {}, rows)));
}

function comparison(direct) {
  const { baseline } = workspace;
  const importedLevel = direct.imported?.level;
  const managerLevel = baseline.levels.find(level => level.id === direct.record.levelId);
  const level = managerLevel ?? baseline.levels.find(level => level.id === importedLevel?.id);
  const explanation = managerLevel ? `Expectations use the manager-selected level: ${managerLevel.name}.`
    : level ? `Expectations use the level from the self-assessment: ${level.name}.`
      : "Set a current level in the manager assessment to compare against expectations.";
  const mismatch = el("p", { class: "as-error", role: "status" });
  const skillIds = new Set(skillsOf(baseline).map(skill => skill.id));
  const unmatched = Object.keys(direct.imported?.ratings ?? {}).filter(id => !skillIds.has(id)).length;
  if (direct.imported) {
    fingerprint(baseline).then(value => {
      if (value !== direct.imported.baseline) mismatch.textContent =
        "Different baseline: ratings are matched by skill ID and shown with this notebook’s labels. Review changed descriptors before drawing conclusions.";
    }).catch(report);
  }
  return [
    el("h3", {}, "Comparison"),
    direct.imported ? p(`Self-assessment from ${direct.imported.name} · ${importedLevel.name} · ${direct.imported.date.slice(0, 10)}`) :
      p("Import this person’s self-assessment to compare both perspectives."),
    small(explanation),
    importedLevel && managerLevel && importedLevel.id !== managerLevel.id ?
      p(`Level differs: self selected ${importedLevel.name}; manager selected ${managerLevel.name}.`, "as-error") : null,
    mismatch,
    unmatched ? small(`${unmatched} imported ${unmatched === 1 ? "rating has" : "ratings have"} no matching skill in this baseline.`) : null,
    table("Self and manager ratings by skill", ["Skill", "Expectation", "Self", "Manager", "Difference"],
      baseline.categories
        .map(category => ({ ...category, skills: category.skills.filter(skill => !level || expectedAt(baseline, skill, level.id) !== null) }))
        .filter(category => category.skills.length).flatMap(category => [
        el("tr", { class: "as-table-group" }, el("th", { colspan: "5" }, category.name)),
        ...category.skills.map(skill => reviewRow(skill, direct, level))
      ]), "as-comparison"),
    p("Use disagreements to ask for concrete examples. A higher self-rating may reflect work the manager hasn’t seen; a higher manager rating may reveal a strength the direct is overlooking.")
  ].filter(Boolean);
}

function directView() {
  const direct = currentDirect();
  return [
    ...heading("Direct reports", "Keep a separate manager assessment for each person. Select a direct report before importing their self-assessment."),
    addDirect(),
    field("Select a direct report", select([["", "Choose a direct report"], ...workspace.directs.map(item =>
      [item.id, item.record.name])], direct?.id ?? "", id => {
      directId = id;
      teamView = "rating";
      tell("");
      render();
      panel.querySelector(".as-direct-picker").focus();
    }, { class: "as-direct-picker" })),
    ...(direct ? [
      el("h3", { class: "as-direct-name" }, direct.record.name),
      actions(
        button("Manager assessment", () => { teamView = "rating"; render(true); }, { "aria-pressed": teamView === "rating" ? "true" : "false" }),
        button("Compare", () => { teamView = "comparison"; render(true); }, { "aria-pressed": teamView === "comparison" ? "true" : "false" }),
        button("Manager results", () => { teamView = "results"; render(true); }, { "aria-pressed": teamView === "results" ? "true" : "false" }),
        button("Import self-assessment", () => chooseFile("assessment", raw => importDirect(raw, direct.id))),
        button("Export manager assessment", () => exportDirect(currentDirect())),
        button("Remove direct report", () => {
          if (!window.confirm(`Remove ${direct.record.name} and both assessments from this notebook?`)) return;
          change(next => { next.directs = next.directs.filter(item => item.id !== direct.id); });
          directId = "";
          render(true);
        })
      ),
      ...(teamView === "comparison" ? comparison(direct) : teamView === "results"
        ? [el("h3", {}, "Manager results"), ...resultSections(direct.record, true)].filter(Boolean)
        : questionnaire(direct.record, direct.id))
    ] : [])
  ];
}

const vagueWords = /\b(?:professionalism|attitude|good|great|passion)\b/i;
const startsRefreshers = new Set();
const dirty = () => { draftDirty = true; };

function draftField(label, value, update, attrs) {
  return field(label, input(value, value => { update(value); dirty(); }, attrs));
}

function redrawEditor(focusId) {
  const opened = new Set([...panel.querySelectorAll("details[open]")].map(node => node.id));
  render();
  for (const id of opened) {
    const node = document.getElementById(id);
    if (node) node.open = true;
  }
  (document.getElementById(focusId) ?? panel.querySelector("h2")).focus();
}

function moveButtons(items, index, label, focus) {
  return [-1, 1].map(offset => {
    const direction = offset < 0 ? "up" : "down";
    return button(`Move ${direction}`, () => {
      [items[index], items[index + offset]] = [items[index + offset], items[index]];
      dirty();
      redrawEditor(focus);
    }, { disabled: !items[index + offset], "aria-label": `Move ${label} ${direction}` });
  });
}

function levelEditor(level, index) {
  const focus = `edit-${level.id}`;
  return el("div", { class: "as-level-edit" }, draftField(`Level ${index + 1} name`, level.name, name => {
    level.name = name;
    panel.querySelectorAll(`[data-level="${level.id}"]`).forEach(node => {
      node.textContent = name.trim() || "Unnamed level";
    });
    startsRefreshers.forEach(refresh => refresh());
  }, { id: focus }),
  actions(...moveButtons(draft.levels, index, level.name || "level", focus),
    button("Remove level", () => {
      draft.levels.splice(index, 1);
      for (const skill of skillsOf(draft)) skill.starts = skill.starts.map(start => start === level.id ? null : start);
      dirty();
      redrawEditor("as-levels-title");
    }, { disabled: draft.levels.length === 1, "aria-label": `Remove level ${level.name}` })));
}

function levelName(levelId) {
  const index = draft.levels.findIndex(level => level.id === levelId);
  return draft.levels[index].name.trim() || `Level ${index + 1}`;
}

function startsSummary(skill) {
  const parts = skill.starts.flatMap((start, index) => start === null ? []
    : [`${draft.labels[index] || `Rating ${index + 1}`} ${levelName(start)}`]);
  return parts.length ? parts.join(" · ") : "Not expected at any level";
}

function startsProblem(skill) {
  const positions = skill.starts.map(start => draft.levels.findIndex(level => level.id === start));
  for (let index = 1; index < 3; index++) {
    const earlier = positions.slice(0, index).filter(position => position >= 0);
    if (positions[index] >= 0 && earlier.some(position => position > positions[index])) {
      return `${draft.labels[index] || `Rating ${index + 1}`} cannot start at an earlier level than a lower rating.`;
    }
  }
  return "";
}

function startsEditor(skill, refresh) {
  const options = [["", "Not expected"], ...draft.levels.map(level => [level.id, level.name.trim() || "Unnamed level"])];
  return el("div", { class: "as-starts" }, draft.labels.map((label, index) => {
    const control = select(options, skill.starts[index] ?? "", value => {
      skill.starts[index] = value || null;
      dirty();
      refresh();
    });
    control.querySelectorAll("option[value]:not([value=''])").forEach(option => { option.dataset.level = option.value; });
    return el("label", { class: "as-field" },
      el("span", {}, "First expected as ", el("span", { "data-rating-label": index }, label || `Rating ${index + 1}`)), control);
  }));
}

function skillEditor(category, skill, index) {
  const summaryId = `edit-${skill.id}`;
  const title = el("span", {}, skill.name || "New skill");
  const timing = el("span", { class: "as-note as-starts-summary" });
  const summary = el("summary", { id: summaryId }, title, timing);
  const order = p("", "as-note as-error");
  order.setAttribute("role", "status");
  const refresh = () => {
    timing.textContent = ` — ${startsSummary(skill)}`;
    order.textContent = startsProblem(skill);
  };
  refresh();
  startsRefreshers.add(refresh);
  const warning = p("", "as-note as-error");
  warning.setAttribute("role", "status");
  function warn() {
    const match = vagueWords.exec([skill.name, ...skill.descriptions].join(" "));
    warning.textContent = match ? `“${match[0]}” can be hard to observe. Describe what someone actually does or produces.` : "";
  }
  warn();
  return el("details", { class: "as-editor-skill", id: `details-${skill.id}` }, summary,
    draftField("Skill name", skill.name, value => {
      skill.name = value;
      title.textContent = value.trim() || "New skill";
      warn();
    }),
    field("Category", select(draft.categories.map(item => [item.id, item.name || "New category"]), category.id, value => {
      const destination = draft.categories.find(item => item.id === value);
      category.skills.splice(index, 1);
      destination.skills.push(skill);
      dirty();
      redrawEditor(summaryId);
    })),
    draftField("Secondary group (optional)", skill.group, value => { skill.group = value; }),
    ...draft.labels.map((label, index) => el("label", { class: "as-field" },
      el("span", { "data-rating-label": index }, label || `Rating ${index + 1}`),
      input(skill.descriptions[index], value => {
        skill.descriptions[index] = value;
        dirty();
        warn();
      }, { multiline: true }))),
    warning,
    startsEditor(skill, refresh),
    order,
    actions(...moveButtons(category.skills, index, skill.name || "skill", summaryId),
      button("Remove skill", () => {
        category.skills.splice(index, 1);
        dirty();
        redrawEditor(`category-${category.id}`);
      }, { "aria-label": `Remove skill ${skill.name}` })));
}

function categoryEditor(category, index) {
  const focus = `category-${category.id}`;
  return el("fieldset", { class: "as-editor-category" }, el("legend", {}, `Category ${index + 1}`),
    draftField("Category name", category.name, value => {
      category.name = value;
      for (const option of panel.querySelectorAll(`option[value="${category.id}"]`)) {
        option.textContent = value.trim() || "New category";
      }
    }, { id: focus }),
    actions(...moveButtons(draft.categories, index, category.name || "category", focus),
      button("Remove category", () => {
        draft.categories.splice(index, 1);
        dirty();
        redrawEditor("as-categories-title");
      }, { "aria-label": `Remove category ${category.name}` })),
    ...category.skills.map((skill, i) => skillEditor(category, skill, i)),
    button("Add skill", () => {
      const id = newId();
      category.skills.push({ id, name: "", group: "", descriptions: ["", "", ""], starts: [null, null, null] });
      dirty();
      redrawEditor(`edit-${id}`);
      document.getElementById(`details-${id}`).open = true;
      document.getElementById(`details-${id}`).querySelector("input").focus();
    }));
}

function replaceBaseline(baseline, reset) {
  change(next => {
    next.baseline = baseline;
    next.self = reconcileRecord(next.self, baseline, reset);
    for (const direct of next.directs) direct.record = reconcileRecord(direct.record, baseline, reset);
  });
  draft = null;
  draftDirty = false;
  render(true);
}

function importBaseline(raw) {
  const baseline = readBaseline(raw);
  if (!window.confirm("Replace the current baseline? This resets levels and questionnaire answers for you and every direct report. Names and imported self-assessments are kept. Unsaved baseline edits will be discarded.")) return;
  replaceBaseline(baseline, true);
  tell("Baseline imported. The questionnaire is ready for new ratings.");
}

function baselineView() {
  draft ??= structuredClone(workspace.baseline);
  startsRefreshers.clear();
  const save = button("Save baseline", () => {
    const baseline = readBaseline(draft);
    const prior = workspace.baseline;
    const activeSkills = new Set(skillsOf(baseline).map(skill => skill.id));
    const activeLevels = new Set(baseline.levels.map(level => level.id));
    if ((skillsOf(prior).some(skill => !activeSkills.has(skill.id)) || prior.levels.some(level => !activeLevels.has(level.id))) &&
      !window.confirm("Save these removals? Local assessments will lose answers for removed skills and selections for removed levels.")) return;
    replaceBaseline(baseline, false);
    tell("Baseline saved. Share it from Files or export it here.");
  });
  const exportSaved = () => button("Export saved baseline", () => {
    if (draftDirty) throw new Error("Save or discard your baseline edits before exporting.");
    download("baseline", workspace.baseline, "skills-baseline");
  });
  return [
    ...heading("Baseline", "Set the levels, questions, and expectations used by everyone who receives this baseline. Edits take effect only when you save."),
    el("aside", { class: "as-guidance" }, el("strong", {}, "Write observed behaviors, not impressions."),
      p("Instead of “Professionalism,” write “Meets committed deadlines or flags risk early.” Each descriptor should say what someone does or produces at that rating.")),
    actions(save, exportSaved(), button("Import baseline", () => chooseFile("baseline", importBaseline)),
      button("Discard edits", () => {
        if (!draftDirty || !window.confirm("Discard your unsaved baseline edits?")) return;
        draft = null;
        draftDirty = false;
        tell("Unsaved edits discarded.");
        render(true);
      })),
    el("h3", {}, "Rating labels"),
    small("Not yet is always available to assessors. The third rating means sufficient proficiency, not exceptional performance."),
    el("div", { class: "as-labels" }, draft.labels.map((value, index) =>
      draftField(`Rating ${index + 1}`, value, label => {
        draft.labels[index] = label;
        for (const labelNode of panel.querySelectorAll(`[data-rating-label="${index}"]`)) {
          labelNode.textContent = label.trim() || `Rating ${index + 1}`;
        }
        startsRefreshers.forEach(refresh => refresh());
      }))),
    el("h3", { id: "as-levels-title", tabindex: "-1" }, "Levels"),
    ...draft.levels.map(levelEditor),
    button("Add level", () => {
      const id = newId();
      draft.levels.push({ id, name: "" });
      dirty();
      redrawEditor(`edit-${id}`);
    }),
    el("h3", { id: "as-categories-title", tabindex: "-1" }, "Categories and skills"),
    small("Open a skill to edit its descriptors, secondary group, and the first level at which each rating is expected. Below the first expected level the skill is not expected; each rating carries forward to every later level. Rename or move a skill without losing its assessment history."),
    ...draft.categories.map(categoryEditor),
    button("Add category", () => {
      const id = newId();
      draft.categories.push({ id, name: "", skills: [] });
      dirty();
      redrawEditor(`category-${id}`);
    }),
    actions(button("Save baseline", () => save.click()), exportSaved())
  ];
}

function restoreWorkspace(raw) {
  const next = readWorkspace(raw);
  if (!window.confirm("Replace all local notebook data with this backup? Export your current workspace first if you need to keep it.")) return;
  persist(next);
  directId = "";
  teamView = "rating";
  draft = null;
  draftDirty = false;
  section = "files";
  render(true);
  tell("Workspace restored in this browser.");
}

function filesView() {
  return [
    ...heading("Files", "Choose the smallest file that contains what you want to share. Anyone with a copy can read the JSON."),
    el("h3", {}, "Your role"),
    p(isManager() ? "Manager: baseline editing and direct reports are shown." :
      "Individual contributor: direct reports and baseline editing are hidden."),
    actions(...roleChoice(), button("Show the walkthrough", () => {
      setGuideDone(workspace.role, false);
      guideStep = 0;
      render(true);
    })),
    el("h3", {}, "Baseline"),
    p(isManager() ? "Share only levels, skills, descriptors, and expectations. Importing one resets local questionnaire answers."
      : "Import the baseline file your manager shared with you. Importing one resets your questionnaire answers."),
    actions(isManager() ? button("Export baseline", () => download("baseline", workspace.baseline, "skills-baseline")) : null,
      button("Import baseline", () => chooseFile("baseline", importBaseline))),
    el("h3", {}, "Self-assessment"),
    p("Share your name, level, ratings, standout flags, and baseline fingerprint. Managers import this from the selected person’s Direct reports view."),
    actions(button("Export self-assessment", exportAssessment)),
    el("h3", {}, "Workspace backup"),
    p(isManager() ? "Keep everything, including names and assessments of direct reports. Store this file privately. Restoring it replaces the entire local workspace."
      : "Keep everything in this notebook. Store this file privately. Restoring it replaces the entire local workspace."),
    actions(button("Export workspace backup", () => download("workspace", workspace, "skills-workspace")),
      button("Restore workspace backup", () => chooseFile("workspace", restoreWorkspace)))
  ];
}

async function initialize() {
  saved = localStorage.getItem(storageKey);
  if (saved !== null) {
    workspace = readWorkspace(unwrap(JSON.parse(saved), "workspace"));
  } else {
    const response = await fetch(new URL("./example-baseline.json", import.meta.url));
    if (!response.ok) throw new Error(`Could not load the default baseline (${response.status}).`);
    const baseline = readBaseline(unwrap(await response.json(), "baseline"));
    persist({ role: null, baseline, self: emptyRecord(), directs: [] });
  }
  tell("");
  render();
}

initialize().catch(error => {
  tell(`Could not open the notebook. ${error.message}`, true);
  panel.replaceChildren(...heading("Notebook unavailable", "Reload to try again, or restore a workspace backup if you have one."),
    button("Restore workspace backup", () => chooseFile("workspace", restoreWorkspace)));
});
