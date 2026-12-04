import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FIXED_MUNICIPALITY, FIXED_POSTAL_CODE, FIXED_PROVINCE, SANTA_MARIA_BARANGAYS } from "@/shared/constants";
import FormSelect from "@/shared/components/FormSelect";

function JobSeekerAddressStep({ form, errors, set, inputClass, labelClass, reqMark }) {
  return (
            <section className="surface p-5">
              <p className="font-mono text-xs tracking-[0.2em] text-primary uppercase mb-4 font-semibold">Step 2 — Address Information</p>
              <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="provinceState" className={labelClass}>Province</Label>
                  <FormSelect id="provinceState" name="provinceState" value={FIXED_PROVINCE} disabled className={inputClass}>
                    <option value={FIXED_PROVINCE}>{FIXED_PROVINCE}</option>
                  </FormSelect>
                </div>
                <div>
                  <Label htmlFor="postalCode" className={labelClass}>Postal Code</Label>
                  <Input id="postalCode" name="postalCode" type="text" disabled value={FIXED_POSTAL_CODE} className={inputClass} />
                </div>
                <div>
                  <Label htmlFor="cityMunicipality" className={labelClass}>City / Municipality</Label>
                  <FormSelect id="cityMunicipality" name="cityMunicipality" value={FIXED_MUNICIPALITY} disabled className={inputClass}>
                    <option value={FIXED_MUNICIPALITY}>{FIXED_MUNICIPALITY}</option>
                  </FormSelect>
                </div>
                <div>
                  <Label htmlFor="barangayDistrict" className={labelClass}>Barangay / District <span className="text-danger">*</span></Label>
                  <FormSelect id="barangayDistrict" name="barangayDistrict" value={form.barangayDistrict} onChange={(e) => set("barangayDistrict", e.target.value)} className={inputClass}>
                    <option value="">Select barangay</option>
                    {form.barangayDistrict && !SANTA_MARIA_BARANGAYS.includes(form.barangayDistrict) && (
                      <option value={form.barangayDistrict}>{form.barangayDistrict}</option>
                    )}
                    {SANTA_MARIA_BARANGAYS.map((b) => <option key={b} value={b}>{b}</option>)}
                  </FormSelect>
                  {errors.barangayDistrict && <p className="text-danger text-xs mt-1">{errors.barangayDistrict}</p>}
                </div>
                <div>
                  <Label htmlFor="streetAddress" className={labelClass}>Street Address{reqMark}</Label>
                  <Input id="streetAddress" name="streetAddress" type="text" placeholder="e.g. Norzagaray-Santa Maria Road" value={form.streetAddress} onChange={(e) => set("streetAddress", e.target.value)} className={inputClass} />
                  {errors.streetAddress && <p className="text-danger text-xs mt-1">{errors.streetAddress}</p>}
                </div>
                <div>
                  <Label htmlFor="subdivisionBuilding" className={labelClass}>Subdivision / Village / Building Name <span className="text-muted-foreground font-normal">(optional)</span></Label>
                  <Input id="subdivisionBuilding" name="subdivisionBuilding" type="text" placeholder="e.g. Greenview Heights" value={form.subdivisionBuilding} onChange={(e) => set("subdivisionBuilding", e.target.value)} className={inputClass} />
                </div>
                <div>
                  <Label htmlFor="lot" className={labelClass}>Lot <span className="text-muted-foreground font-normal">(optional)</span></Label>
                  <Input id="lot" name="lot" type="text" inputMode="numeric" placeholder="e.g. 12" value={form.lot} onChange={(e) => set("lot", e.target.value.replace(/\D/g, ""))} className={inputClass} />
                </div>
                <div>
                  <Label htmlFor="block" className={labelClass}>Block <span className="text-muted-foreground font-normal">(optional)</span></Label>
                  <Input id="block" name="block" type="text" inputMode="numeric" placeholder="e.g. 4" value={form.block} onChange={(e) => set("block", e.target.value.replace(/\D/g, ""))} className={inputClass} />
                </div>
              </div>
              </div>
            </section>
  );
}

export default JobSeekerAddressStep;
