import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eye, EyeOff } from "lucide-react";
import { EMPLOYMENT_STATUSES, NATIONALITIES } from "@/shared/constants";
import { formatPhoneDisplay, normalizePhone, withPrefix } from "@/shared/utils/phone";
import { PASSWORD_HINT } from "@/shared/utils/password";
import ResumePicker from "@/shared/components/ResumePicker";
import FormSelect from "@/shared/components/FormSelect";
import PasswordRequirements from "@/shared/components/PasswordRequirements";

function JobSeekerPersonalStep({ form, errors, set, autofillStatus, autofillTouched = [], handleResumeChange, inputClass, labelClass, reqMark }) {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  return (
            <section className="surface p-5">
              <p className="font-mono text-xs tracking-[0.2em] text-primary uppercase mb-4 font-semibold">Step 1 — Personal Details</p>
              <div className="space-y-4">
            <ResumePicker
              id="resumeAutofill"
              label="Autofill from resume (PDF or DOCX only)"
              labelClassName={labelClass}
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={handleResumeChange}
              help="PDF up to 2 MB or DOCX up to 5 MB. We'll fill in details below; review and edit them before continuing."
              status={autofillStatus}
              statusProps={{ "data-autofill-touched": autofillTouched.join(",") }}
              reviewAcknowledgement={{
                id: "resumeReviewConfirmed",
                required: !!form.resumeAttached,
                checked: form.resumeReviewConfirmed,
                onChange: (checked) => set("resumeReviewConfirmed", checked),
                error: errors.resumeReviewConfirmed,
                label: "I understand resume autofill can make mistakes and will review and correct the extracted information before continuing.",
              }}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <div data-invalid={!!errors.firstName}>
                <Label htmlFor="firstName" className={labelClass}>First Name{reqMark}</Label>
                <Input id="firstName" name="firstName" type="text" placeholder="e.g. Juan" value={form.firstName} onChange={(e) => set("firstName", e.target.value)} className={inputClass} />
                {errors.firstName && <p className="text-danger text-xs mt-1">{errors.firstName}</p>}
              </div>
              <div data-invalid={!!errors.middleName}>
                <Label htmlFor="middleName" className={labelClass}>Middle Name <span className="text-muted-foreground font-normal">(optional)</span></Label>
                <Input id="middleName" name="middleName" type="text" placeholder="e.g. Santos" value={form.middleName} onChange={(e) => set("middleName", e.target.value)} className={inputClass} />
                {errors.middleName && <p className="text-danger text-xs mt-1">{errors.middleName}</p>}
              </div>
              <div data-invalid={!!errors.lastName}>
                <Label htmlFor="lastName" className={labelClass}>Last Name{reqMark}</Label>
                <Input id="lastName" name="lastName" type="text" placeholder="e.g. Dela Cruz" value={form.lastName} onChange={(e) => set("lastName", e.target.value)} className={inputClass} />
                {errors.lastName && <p className="text-danger text-xs mt-1">{errors.lastName}</p>}
              </div>
              <div data-invalid={!!errors.suffix}>
                <Label htmlFor="suffix" className={labelClass}>Suffix <span className="text-muted-foreground font-normal">(optional)</span></Label>
                <Input id="suffix" name="suffix" type="text" placeholder="e.g. Jr., Sr., III" value={form.suffix} onChange={(e) => set("suffix", e.target.value)} className={inputClass} />
                {errors.suffix && <p className="text-danger text-xs mt-1">{errors.suffix}</p>}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div data-invalid={!!errors.birthdate}>
                <Label htmlFor="birthdate" className={labelClass}>Birthday{reqMark}</Label>
                <Input id="birthdate" name="birthdate" type="date" max={new Date().toISOString().slice(0, 10)} value={form.birthdate} onChange={(e) => set("birthdate", e.target.value)} className={inputClass} />
                {errors.birthdate && <p className="text-danger text-xs mt-1">{errors.birthdate}</p>}
              </div>
              <div data-invalid={!!errors.nationality}>
                <Label htmlFor="nationality" className={labelClass}>Nationality{reqMark}</Label>
                <FormSelect id="nationality" name="nationality" value={form.nationality} onChange={(e) => set("nationality", e.target.value)} className={inputClass}>
                  {NATIONALITIES.map((n) => <option key={n} value={n}>{n}</option>)}
                </FormSelect>
                {errors.nationality && <p className="text-danger text-xs mt-1">{errors.nationality}</p>}
              </div>
              <div data-invalid={!!errors.employmentStatus}>
                <Label htmlFor="employmentStatus" className={labelClass}>Employment Status{reqMark}</Label>
                <FormSelect id="employmentStatus" name="employmentStatus" value={form.employmentStatus} onChange={(e) => set("employmentStatus", e.target.value)} className={inputClass}>
                  <option value="">Select status</option>
                  {EMPLOYMENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </FormSelect>
                {errors.employmentStatus && <p className="text-danger text-xs mt-1">{errors.employmentStatus}</p>}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div data-invalid={!!errors.mobileNumber}>
                <Label htmlFor="mobileNumber" className={labelClass}>Mobile Number{reqMark}</Label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground select-none">+63</span>
                  <Input id="mobileNumber" name="mobileNumber" type="tel" inputMode="numeric" placeholder="917 123 4567" value={formatPhoneDisplay(form.mobileNumber)} onChange={(e) => set("mobileNumber", withPrefix(e.target.value))} onBlur={() => set("mobileNumber", normalizePhone(form.mobileNumber))} className={`${inputClass} pl-12`} />
                </div>
                {errors.mobileNumber && <p className="text-danger text-xs mt-1">{errors.mobileNumber}</p>}
              </div>

              <div data-invalid={!!errors.email}>
                <Label htmlFor="email" className={labelClass}>Email Address{reqMark}</Label>
                <Input id="email" name="email" type="email" placeholder="juan.delacruz@example.com" value={form.email} onChange={(e) => set("email", e.target.value)} className={inputClass} />
                {errors.email && <p className="text-danger text-xs mt-1">{errors.email}</p>}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div data-invalid={!!errors.password}>
                <Label htmlFor="password" className={labelClass}>Password{reqMark}</Label>
                <div className="relative">
                  <Input id="password" name="password" type={showPassword ? "text" : "password"} placeholder={PASSWORD_HINT} value={form.password} onChange={(e) => set("password", e.target.value)} className={`${inputClass} pr-10`} />
                  <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword((v) => !v)}>
                    {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </div>
                <PasswordRequirements value={form.password} />
                {errors.password && <p className="text-danger text-xs mt-1">{errors.password}</p>}
              </div>
              <div data-invalid={!!errors.confirmPassword}>
                <Label htmlFor="confirmPassword" className={labelClass}>Confirm Password{reqMark}</Label>
                <div className="relative">
                  <Input id="confirmPassword" name="confirmPassword" type={showConfirmPassword ? "text" : "password"} placeholder="Re-enter password" value={form.confirmPassword} onChange={(e) => set("confirmPassword", e.target.value)} className={`${inputClass} pr-10`} />
                  <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" aria-label={showConfirmPassword ? "Hide password" : "Show password"} aria-pressed={showConfirmPassword} onClick={() => setShowConfirmPassword((v) => !v)}>
                    {showConfirmPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </div>
                {errors.confirmPassword && <p className="text-danger text-xs mt-1">{errors.confirmPassword}</p>}
              </div>
            </div>
              </div>
            </section>
  );
}

export default JobSeekerPersonalStep;
