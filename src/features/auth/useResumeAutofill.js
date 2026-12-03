import { useRef, useState } from "react";
import { mapResumeText } from "@/shared/utils/resumeAutofill";
import { MAX_PDF_SIZE, MAX_RESUME_SIZE } from "./jobSeekerRegistration";

const FIELD_LABELS = {
  firstName: "First name",
  middleName: "Middle name",
  lastName: "Last name",
  email: "Email",
  mobileNumber: "Mobile number",
  birthdate: "Birthdate",
  streetAddress: "Street address",
  subdivisionBuilding: "Subdivision/Building",
  barangayDistrict: "Barangay/District",
  cityMunicipality: "City/Municipality",
  provinceState: "Province/State",
  postalCode: "Postal code",
  skills: "Skills",
  education: "Education",
};

export function useResumeAutofill({ form, setForm, education, setEducation }) {
  const [autofillStatus, setAutofillStatus] = useState("");
  const [touched, setTouched] = useState([]);
  const parseSeqRef = useRef(0);
  async function handleResumeChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (ext !== "pdf" && ext !== "docx") {
      setTouched([]);
      setAutofillStatus("Couldn't read this format — upload a PDF or DOCX to autofill.");
      return;
    }
    if (ext === "pdf" && file.size > MAX_PDF_SIZE) {
      setTouched([]);
      setAutofillStatus("PDF files must be 2 MB or smaller.");
      return;
    }
    if (file.size > MAX_RESUME_SIZE) {
      setTouched([]);
      setAutofillStatus("DOCX files must be 5 MB or smaller.");
      return;
    }
    const seq = ++parseSeqRef.current;
    setAutofillStatus("Reading your resume…");
    try {
      const { extractResumeText } = await import("@/shared/lib/resumeText");
      const text = await extractResumeText(file);
      if (seq !== parseSeqRef.current) return;
      const mapped = mapResumeText(text);

      const detectedSkills = Array.isArray(mapped.skills) ? mapped.skills : [];

      const filled = {};
      const touchedKeys = [];
      for (const [key, value] of Object.entries(mapped)) {
        // ponytail: houseNumberUnit fill dropped — Lot/Block are digit-only today; old values ("blk. 17 lot 21") don't fit. Street peel keeps blk/lot in streetAddress.
        if (key === "skills" || key === "education" || key === "houseNumberUnit") continue;
        if (!String(value || "").trim()) continue;
        const pv = form?.[key];
        const prevSet = Array.isArray(pv) ? pv.length > 0 : String(pv || "").trim() !== "";
        if (!prevSet) {
          filled[key] = value;
          touchedKeys.push(key);
        }
      }

      const asList = (value) => (Array.isArray(value)
        ? [...value]
        : String(value || "").split(",").map((s) => s.trim()).filter(Boolean));
      const prevSkills = asList(form?.skills);
      const simulatedSkills = [...prevSkills];
      for (const s of detectedSkills) {
        if (simulatedSkills.length >= 20) break;
        if (!simulatedSkills.some((t) => t.toLowerCase() === s.toLowerCase())) simulatedSkills.push(s);
      }
      const skillsAdded = simulatedSkills.length > prevSkills.length;

      // year left blank on purpose — the mapper takes the first year of a range ("2018 - 2022" → 2018) and "Present" as a plain year; end_year must be the real graduation year.
      const edu = Object.fromEntries(
        Object.entries(mapped.education || {})
          .filter(([key, value]) => key !== "year" && String(value || "").trim()),
      );
      const keptNow = {};
      for (const [k, v] of Object.entries(edu)) {
        if (!String(education?.[k] || "").trim()) keptNow[k] = v;
      }
      const eduAdded = Object.keys(keptNow).length > 0;
      setForm((prev) => {
        const merged = {};
        for (const [key, value] of Object.entries(filled)) {
          const pv = prev[key];
          const prevSet = Array.isArray(pv) ? pv.length > 0 : String(pv || "").trim() !== "";
          if (!prevSet) merged[key] = value;
        }
        return {
          ...prev,
          ...merged,
          ...(detectedSkills.length
            ? {
                skills: (() => {
                  const current = asList(prev.skills);
                  for (const s of detectedSkills) {
                    if (current.length >= 20) break;
                    if (!current.some((t) => t.toLowerCase() === s.toLowerCase())) current.push(s);
                  }
                  return current;
                })(),
              }
            : {}),
          resumeAttached: true,
          resumeReviewConfirmed: false,
        };
      });

      if (Object.keys(edu).length) {
        setEducation((prev) => {
          const kept = {};
          for (const [k, v] of Object.entries(edu)) {
            if (!String(prev[k] || "").trim()) kept[k] = v;
          }
          return Object.keys(kept).length ? { ...prev, ...kept } : prev;
        });
      }

      if (detectedSkills.length && skillsAdded) touchedKeys.push("skills");
      if (eduAdded) touchedKeys.push("education");

      setTouched(touchedKeys);
      if (touchedKeys.length) {
        const labels = touchedKeys.map((k) => FIELD_LABELS[k]).join(", ");
        setAutofillStatus(`Autofill done — please check: ${labels}.`);
      } else {
        setAutofillStatus("Couldn't find any details to fill in — enter them manually.");
      }
    } catch (err) {
      if (seq !== parseSeqRef.current) return;
      setTouched([]);
      setAutofillStatus(err?.message || "Couldn't read this resume — enter them manually.");
    }
  }

  return { autofillStatus, touched, handleResumeChange };
}