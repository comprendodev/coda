// The New case form, which creates a case with POST /cases, and the same
// form filled in to edit a case with POST /cases/{case_id}/metadata.

import { consented } from "./format.js";

const page = document.querySelector(".form-page");
const caseId = page.dataset.caseId || null;
const editing = caseId != null;
const form = document.getElementById("case-form");
const message = document.getElementById("form-message");
const formError = document.getElementById("form-error");
const submit = document.getElementById("form-submit");
const caseIdInput = document.getElementById("case-id");

// Profile fields kept as positive numbers, by their name in the form
const MEASUREMENTS = [
  "birth_weight_g",
  "weight_kg_admission",
  "weight_kg_death",
  "muac_cm_admission",
  "muac_cm_death",
];
// Profile fields that apply only to children
const CHILD_ONLY = ["stillbirth", "birth_weight_g", "muac_cm_admission",
  "muac_cm_death"];

// The revision of the case on screen, which the server checks on save
let revision = null;
// The case ID the case had when the form was opened
let savedCaseId = "";

function field(name) {
  return form.elements.namedItem(name);
}

function errorFor(input) {
  return document.getElementById(`${input.id}-error`);
}

function showFieldError(input, text) {
  const error = errorFor(input);
  error.textContent = text;
  error.hidden = false;
  input.setAttribute("aria-invalid", "true");
  input.setAttribute(
    "aria-describedby",
    [input.dataset.describedBy, error.id].filter(Boolean).join(" "),
  );
}

function clearFieldError(input) {
  const error = errorFor(input);
  if (!error) return;
  error.hidden = true;
  error.textContent = "";
  input.removeAttribute("aria-invalid");
  if (input.dataset.describedBy) {
    input.setAttribute("aria-describedby", input.dataset.describedBy);
  } else {
    input.removeAttribute("aria-describedby");
  }
}

function showFormError(text) {
  formError.textContent = text;
  formError.hidden = !text;
}

// The person using this browser, as entered in the interface at /
function currentUser() {
  try {
    const user = JSON.parse(localStorage.getItem("codaUser") || "{}");
    return { name: user.name || "", id: user.id || "" };
  } catch {
    return {};
  }
}

function cohort() {
  const checked = form.querySelector('input[name="cohort"]:checked');
  return checked ? checked.value : "";
}

// Show the fields that apply to children unless the case is an adult's
function applyCohort() {
  const adult = cohort() === "adult";
  for (const node of form.querySelectorAll("[data-child-only]")) {
    node.hidden = adult;
  }
  const hiv = field("hiv_status");
  if (adult && hiv.value === "exposed") hiv.value = "";
}

function today() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// A number typed in the form, or null when the field is empty. NaN marks a
// value that is not a number.
function numberValue(input) {
  const text = input.value.trim();
  if (text === "" && !input.validity.badInput) return null;
  const value = Number(text);
  return text === "" || Number.isNaN(value) ? NaN : value;
}

// Check the form and mark each field that is wrong. Returns whether the
// form can be saved.
function validate() {
  let valid = true;
  for (const input of form.querySelectorAll("[aria-invalid]")) {
    clearFieldError(input);
  }
  const fail = (input, text) => {
    showFieldError(input, text);
    if (valid) input.focus();
    valid = false;
  };

  if (!caseIdInput.readOnly && !caseIdInput.value.trim()) {
    fail(caseIdInput, "Enter a case ID.");
  }
  const age = numberValue(field("age_value"));
  if (Number.isNaN(age) || age < 0) {
    fail(field("age_value"), "Enter the age as a number, 0 or more.");
  }
  const day = field("date_of_death");
  if (day.validity.badInput) {
    fail(day, "Enter a full date.");
  } else if (day.value && day.value > today()) {
    fail(day, "The date of death cannot be in the future.");
  }
  for (const name of MEASUREMENTS) {
    const input = field(name);
    if (input.closest("[hidden]")) continue;
    const value = numberValue(input);
    if (Number.isNaN(value) || value === 0 || value < 0) {
      fail(input, "Enter a number greater than 0, or leave it empty.");
    }
  }
  return valid;
}

// The metadata the form holds. The server replaces all of a case's
// metadata on each save, so every field is sent.
function metadata() {
  const adult = cohort() === "adult";
  const age = numberValue(field("age_value"));
  const profile = {
    cohort: cohort() || null,
    age: age == null ? null : { value: age, unit: field("age_unit").value },
    stillbirth: !adult && field("stillbirth").checked,
    date_of_death: field("date_of_death").value || null,
    sex: field("sex").value || null,
    manner_of_death: field("manner_of_death").value || null,
    hiv_status: field("hiv_status").value || null,
  };
  for (const name of MEASUREMENTS) {
    profile[name] =
      adult && CHILD_ONLY.includes(name) ? null : numberValue(field(name));
  }
  return { case_id: caseIdInput.value.trim() || null, profile };
}

function fill(data) {
  const meta = data.metadata || {};
  const profile = meta.profile || {};
  savedCaseId = meta.case_id || "";
  caseIdInput.value = savedCaseId;
  // A case ID stays as it was given. A case created without one can be
  // given one here.
  caseIdInput.readOnly = Boolean(savedCaseId);
  field("sex").value = profile.sex || "";
  field("age_value").value = profile.age ? profile.age.value ?? "" : "";
  if (profile.age && profile.age.unit) {
    field("age_unit").value = profile.age.unit;
  }
  field("date_of_death").value = profile.date_of_death || "";
  for (const radio of form.querySelectorAll('input[name="cohort"]')) {
    radio.checked = radio.value === profile.cohort;
  }
  field("manner_of_death").value = profile.manner_of_death || "";
  field("hiv_status").value = profile.hiv_status || "";
  field("stillbirth").checked = Boolean(profile.stillbirth);
  for (const name of MEASUREMENTS) {
    field(name).value = profile[name] ?? "";
  }
  applyCohort();
}

// Whether another stored case has this case ID. The server compares IDs
// without case and surrounding spaces.
async function caseIdTaken(id) {
  try {
    const response = await fetch("/case-ids", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ case_id: id }),
    });
    if (!response.ok) return false;
    return (await response.json()).taken === true;
  } catch {
    return false;
  }
}

function sameId(a, b) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

async function checkCaseId() {
  const id = caseIdInput.value.trim();
  if (!id || caseIdInput.readOnly || sameId(id, savedCaseId)) return true;
  if (await caseIdTaken(id)) {
    showFieldError(caseIdInput, "Another case already uses this ID.");
    return false;
  }
  return true;
}

async function suggestCaseId() {
  try {
    const response = await fetch("/next-case-id");
    if (!response.ok) return;
    const { case_id: suggested } = await response.json();
    if (!caseIdInput.value) caseIdInput.value = suggested;
  } catch {
    // The field stays empty for the operator to fill in
  }
}

async function loadCase() {
  let response;
  try {
    response = await fetch(`/cases/${encodeURIComponent(caseId)}`);
  } catch {
    message.textContent = "Could not reach the server. Reload to try again.";
    return;
  }
  if (response.status === 404) {
    message.textContent =
      "This case does not exist, or stored cases are not available on " +
      "this device.";
    return;
  }
  if (!response.ok) {
    message.textContent = "Could not load the case. Reload to try again.";
    return;
  }
  const data = await response.json();
  revision = data.revision ?? null;
  fill(data);
  if (data.in_progress) {
    message.textContent =
      "This case is being recorded. Its details can be edited once the " +
      "recording stops.";
    return;
  }
  message.hidden = true;
  form.hidden = false;
}

function saveFailedMessage(status, detail) {
  if (status === 404) {
    return editing
      ? "This case no longer exists, or this server no longer stores cases."
      : "This server does not store cases, so the case was not created.";
  }
  if (detail === "changed") {
    return (
      "Someone else changed this case since you opened it. Reload the " +
      "page to see their changes, then make yours again."
    );
  }
  if (detail === "in_use") {
    return (
      "This case is being recorded. Save your changes once the recording " +
      "stops."
    );
  }
  if (status === 422) return "The server did not accept these details.";
  return "The case could not be saved. Try again.";
}

async function save(event) {
  event.preventDefault();
  if (submit.disabled) return;
  showFormError("");
  if (!validate()) return;

  // Held until the server answers, so that a second click cannot create a
  // second case
  submit.disabled = true;
  const label = submit.textContent;
  submit.textContent = editing ? "Saving…" : "Creating…";
  let saved = false;
  try {
    if (!(await checkCaseId())) {
      caseIdInput.focus();
      return;
    }
    const body = { metadata: metadata(), user: currentUser() };
    if (editing) body.revision = revision;
    let response;
    try {
      response = await fetch(
        editing ? `/cases/${encodeURIComponent(caseId)}/metadata` : "/cases",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
    } catch {
      showFormError("Could not reach the server. Try again.");
      return;
    }
    if (response.ok) {
      const result = await response.json();
      const id = editing ? caseId : result.case_id;
      // The button stays held while the case overview opens
      saved = true;
      location.assign(`/app/cases/${encodeURIComponent(id)}`);
      return;
    }
    let detail = null;
    try {
      detail = (await response.json()).detail;
    } catch {
      // No detail to show
    }
    // A clash of case IDs found by the server after the check above
    if (response.status === 409 && !["changed", "in_use"].includes(detail)) {
      showFieldError(caseIdInput, "Another case already uses this ID.");
      caseIdInput.focus();
      return;
    }
    showFormError(saveFailedMessage(response.status, detail));
  } finally {
    if (!saved) {
      submit.disabled = false;
      submit.textContent = label;
    }
  }
}

function start() {
  for (const input of form.querySelectorAll("[aria-describedby]")) {
    input.dataset.describedBy = input.getAttribute("aria-describedby");
  }
  for (const radio of form.querySelectorAll('input[name="cohort"]')) {
    radio.addEventListener("change", applyCohort);
  }
  for (const input of form.querySelectorAll("input, select")) {
    input.addEventListener("input", () => clearFieldError(input));
  }
  caseIdInput.addEventListener("change", checkCaseId);
  form.addEventListener("submit", save);

  if (editing) {
    loadCase();
    return;
  }
  const defaultCohort = page.dataset.defaultCohort;
  for (const radio of form.querySelectorAll('input[name="cohort"]')) {
    radio.checked = radio.value === defaultCohort;
  }
  applyCohort();
  suggestCaseId();
}

if (consented) start();
