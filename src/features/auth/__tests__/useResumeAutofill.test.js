import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useResumeAutofill } from "../useResumeAutofill";
import { EMPTY_FORM, MAX_PDF_SIZE, MAX_RESUME_SIZE } from "../jobSeekerRegistration";
import { extractResumeText } from "@/shared/lib/resumeText";

vi.mock("@/shared/lib/resumeText", () => ({ extractResumeText: vi.fn() }));

// Fixtures copied verbatim from src/shared/utils/__tests__/resumeAutofill.test.js.
const SAMPLE = `Juan Dela Cruz
Email: juan.delacruz@example.com
Mobile: 09171234567
Birthdate: 1990-05-04
Address: Norzagaray-Santa Maria Road
City: Santa Maria
Province: Bulacan
Postal Code: 3022`;

const HANS_EDUCATION = 'HANS PALAD\nCORNELIA M. DE JESUS MEMORIAL\nSCHOOL (GRADE 1 - 6)\nMATER DEI ACADEMY (GRADE 7 - 9)\nPULONG BUHANGIN NATIONAL HIGH\nSCHOOL (GRADE 10)\nMATER DEI ACADEMY (GRADE 11 - 12)\nBSIT PUP SANTA MARIA (2023 - Present)\nE D U C A T I O N   H I S T O R Y';

const WRAPPED_ADDRESS = 'HANS PALAD\nblk. 17 lot 21, abarca\nstreet, cityland, Pulong\nBuhangin, Sta Maria, 3017,\nBulacan, Philippines\nP R O G R A M M I N G';

const SKILLS = 'Juan Dela Cruz\nSkills: Data Entry, communication, DATA ENTRY\n• Teamwork';

// The education line from the restored mapper fixture, with the range variant
// swapped in so the mapper reports a start year for a range.
const EDU_PRESENT = 'BSIT PUP SANTA MARIA (2023 - Present)';
const EDU_RANGE = 'BSIT PUP SANTA MARIA (2018 - 2022)';

function makeFile(name, size = 4, type = "") {
  const file = new File(["x"], name, { type });
  if (size > file.size) Object.defineProperty(file, "size", { value: size });
  return file;
}

function pickEvent(file) {
  return { target: { files: [file], value: `C:\\fakepath\\${file.name}` } };
}

function useHarness({ form: initialForm = {}, education: initialEducation = {} } = {}) {
  const [form, setForm] = useState({ ...EMPTY_FORM, ...initialForm });
  const [education, setEducation] = useState({
    level: "",
    school: "",
    field: "",
    year: "",
    studying: false,
    ...initialEducation,
  });
  const autofill = useResumeAutofill({ form, setForm, education, setEducation });
  return { ...autofill, form, education, setForm };
}

async function pick(result, file) {
  await act(async () => {
    await result.current.handleResumeChange(pickEvent(file));
  });
}

beforeEach(() => {
  extractResumeText.mockReset();
});

describe("useResumeAutofill", () => {
  it("fills empty fields and reports them", async () => {
    extractResumeText.mockResolvedValue(SAMPLE);
    const { result } = renderHook(() => useHarness());
    const file = makeFile("resume.pdf", 4, "application/pdf");

    await pick(result, file);

    expect(result.current.form).toMatchObject({
      firstName: "Juan",
      lastName: "Dela Cruz",
      email: "juan.delacruz@example.com",
      mobileNumber: "+639171234567",
      birthdate: "1990-05-04",
      streetAddress: "Norzagaray-Santa Maria Road",
      resumeAttached: true,
    });
    expect(result.current.touched).toEqual([
      "firstName",
      "lastName",
      "email",
      "mobileNumber",
      "birthdate",
      "streetAddress",
    ]);
    expect(result.current.autofillStatus).toBe(
      "Autofill done — please check: First name, Last name, Email, Mobile number, Birthdate, Street address.",
    );
  });

  it("never overwrites a typed value", async () => {
    extractResumeText.mockResolvedValue(SAMPLE);
    const { result } = renderHook(() => useHarness({ form: { firstName: "Maria" } }));

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.form.firstName).toBe("Maria");
    expect(result.current.form.lastName).toBe("Dela Cruz");
    expect(result.current.touched).not.toContain("firstName");
  });

  it("keeps a value typed while extraction is still running", async () => {
    let resolveText;
    extractResumeText.mockReturnValue(new Promise((resolve) => { resolveText = resolve; }));
    const { result } = renderHook(() => useHarness());
    let pending;
    act(() => {
      pending = result.current.handleResumeChange(pickEvent(makeFile("resume.pdf", 4, "application/pdf")));
    });
    await waitFor(() => expect(extractResumeText).toHaveBeenCalled());

    act(() => {
      result.current.setForm((prev) => ({ ...prev, firstName: "Maria" }));
    });
    await act(async () => {
      resolveText(SAMPLE);
      await pending;
    });

    expect(result.current.form.firstName).toBe("Maria");
  });

  it("does not claim Skills when the list is already at the cap", async () => {
    extractResumeText.mockResolvedValue(SKILLS);
    const full = Array.from({ length: 20 }, (_, i) => `Existing${i}`);
    const { result } = renderHook(() => useHarness({ form: { skills: full } }));

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.form.skills).toEqual(full);
    expect(result.current.touched).not.toContain("skills");
    expect(result.current.autofillStatus).not.toContain("Skills");
  });

  it("appends skills deduped case-insensitively", async () => {
    extractResumeText.mockResolvedValue(SKILLS);
    const { result } = renderHook(() => useHarness({ form: { skills: ["Communication"] } }));

    await pick(result, makeFile("resume.docx", 4));

    expect(result.current.form.skills).toEqual(["Communication", "Data Entry", "Teamwork"]);
    expect(result.current.touched).toContain("skills");
  });

  it("caps appended skills at 20", async () => {
    const existing = Array.from({ length: 19 }, (_, i) => `Existing${i}`);
    const many = Array.from({ length: 25 }, (_, i) => `Skill${i}`).join(", ");
    extractResumeText.mockResolvedValue(`Skills: ${many}`);
    const { result } = renderHook(() => useHarness({ form: { skills: existing } }));

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.form.skills).toHaveLength(20);
    expect(result.current.form.skills.slice(0, 19)).toEqual(existing);
    expect(result.current.form.skills[19]).toBe("Skill0");
  });

  it("merges education into empty keys only and preserves studying", async () => {
    extractResumeText.mockResolvedValue(HANS_EDUCATION);
    const { result } = renderHook(() =>
      useHarness({
        education: { level: "", school: "My School", field: "", year: "2020", studying: true },
      }),
    );

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.education).toEqual({
      level: "College",
      school: "My School",
      field: "BSIT",
      year: "2020",
      studying: true,
    });
  });

  it("keeps an empty education year empty when the resume has no education", async () => {
    extractResumeText.mockResolvedValue(SAMPLE);
    const { result } = renderHook(() => useHarness());

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.education).toEqual({ level: "", school: "", field: "", year: "", studying: false });
  });

  it("names Education in the status when education fields fill", async () => {
    extractResumeText.mockResolvedValue(HANS_EDUCATION);
    const { result } = renderHook(() => useHarness());

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.touched).toContain("education");
    expect(result.current.autofillStatus).toContain("Education");
  });

  it("reports Education alone for an education-only resume", async () => {
    extractResumeText.mockResolvedValue(EDU_PRESENT);
    const { result } = renderHook(() => useHarness());

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.autofillStatus).toBe("Autofill done — please check: Education.");
    expect(result.current.education).toMatchObject({ level: "College", school: "PUP SANTA MARIA", field: "BSIT" });
  });

  it("leaves the graduation year blank for a range", async () => {
    extractResumeText.mockResolvedValue(EDU_RANGE);
    const { result } = renderHook(() => useHarness());

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.education.level).toBe("College");
    expect(result.current.education.year).toBe("");
  });

  it('leaves the graduation year blank for "Present"', async () => {
    extractResumeText.mockResolvedValue(HANS_EDUCATION);
    const { result } = renderHook(() => useHarness());

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.education.level).toBe("College");
    expect(result.current.education.year).toBe("");
  });

  it("drops the houseNumberUnit fill", async () => {
    extractResumeText.mockResolvedValue(WRAPPED_ADDRESS);
    const { result } = renderHook(() => useHarness());

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.form.lot).toBe("");
    expect(result.current.form.streetAddress).toBe("abarca street");
    expect(result.current.touched).not.toContain("houseNumberUnit");
    expect(result.current.autofillStatus).not.toContain("House/Unit");
  });

  it("rejects a wrong extension without touching the form", async () => {
    const { result } = renderHook(() => useHarness());
    const before = result.current.form;

    await pick(result, makeFile("resume.txt", 4, "text/plain"));

    expect(result.current.autofillStatus).toBe("Couldn't read this format — upload a PDF or DOCX to autofill.");
    expect(result.current.form).toEqual(before);
    expect(extractResumeText).not.toHaveBeenCalled();
  });

  it("rejects a PDF over 2 MB without touching the form", async () => {
    const { result } = renderHook(() => useHarness());
    const before = result.current.form;

    await pick(result, makeFile("resume.pdf", MAX_PDF_SIZE + 1, "application/pdf"));

    expect(result.current.autofillStatus).toBe("PDF files must be 2 MB or smaller.");
    expect(result.current.form).toEqual(before);
    expect(extractResumeText).not.toHaveBeenCalled();
  });

  it("rejects a DOCX over 5 MB without touching the form", async () => {
    const { result } = renderHook(() => useHarness());
    const before = result.current.form;

    await pick(result, makeFile("resume.docx", MAX_RESUME_SIZE + 1));

    expect(result.current.autofillStatus).toBe("DOCX files must be 5 MB or smaller.");
    expect(result.current.form).toEqual(before);
    expect(extractResumeText).not.toHaveBeenCalled();
  });

  it("shows the extraction error and keeps the form untouched", async () => {
    extractResumeText.mockRejectedValue(new Error("Invalid PDF structure"));
    const { result } = renderHook(() => useHarness());
    const before = result.current.form;

    await pick(result, makeFile("resume.pdf", 4, "application/pdf"));

    expect(result.current.autofillStatus).toBe("Invalid PDF structure");
    expect(result.current.form).toEqual(before);
    expect(result.current.touched).toEqual([]);
  });
});
