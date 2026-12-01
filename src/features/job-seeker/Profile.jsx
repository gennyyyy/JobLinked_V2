import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { FileText, ImagePlus, MoreHorizontal, Settings2, Trash2, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import useAuth from '@/shared/hooks/useAuth'
import { updateProfile } from '@/shared/services/auth'
import { uploadAvatar, removeAvatar, fetchAvatarObjectUrl, validateImageFile } from '@/shared/services/images'
import { uploadResume, listResumes, deleteResume, validateFile, signedUrl } from '@/shared/services/documents'
import { buildFullName, nameChangeLockHelp, nameError, sanitizeName } from '@/shared/utils/names'
import { titleCase } from '@/shared/utils/titleCase'
import { formatPhoneDisplay, isValidPhone, normalizePhone, withPrefix } from '@/shared/utils/phone'
import { listEducation, addEducation, removeEducation, listEmployment } from '@/shared/services/seekers'
import { InlineError } from '@/shared/components/dashboard'
import Toast from '@/shared/components/Toast'
import { TextField, SelectField, Notice, EmptyState, StatusBadge } from '@/shared/components/design'
import TabbedProfileLayout from '@/shared/components/TabbedProfileLayout'
import AccountSettings, { PrivacyPanel } from '@/shared/components/AccountSettings'
import MfaPanel from '@/shared/components/MfaPanel'
import SessionsPanel from '@/shared/components/SessionsPanel'
import ChangePassword from '@/shared/components/ChangePassword'
import { TabsContent } from '@/components/ui/tabs'
import { FIXED_MUNICIPALITY, FIXED_POSTAL_CODE, FIXED_PROVINCE, NATIONALITIES, SANTA_MARIA_BARANGAYS } from '@/shared/constants'
import { EDUCATION_LEVELS } from '../auth/jobSeekerRegistration'
import useVocabulary from '@/shared/hooks/useVocabulary'
import VocabularyPicker from '@/shared/components/VocabularyPicker'
import TagField from '@/shared/components/TagField'
import ImageCropModal from '@/shared/components/ImageCropModal'

const splitList = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean)

// Same en-PH short date as Employment Tracking.
const formatDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })
  : '—')

const isCurrentEmployment = (record) => Boolean(record.is_current) || !record.end_date

const PHONE_ERROR = 'Enter a valid Philippine contact number.'

// Person-name inputs: the default strips every non-name character; the `true`
// fields are the ones where a period is part of the value (Jr., M.). The legacy
// full name accepts a suffix period too.
const NAME_FIELDS = new Map([
  ['name', true], ['firstName', false], ['middleName', true], ['lastName', false], ['suffix', true],
])

const EMPTY_FORM = {
  name: '', firstName: '', middleName: '', lastName: '', suffix: '',
  phone: '', headline: '', birthdate: '', nationality: '', employmentStatus: '',
  lot: '', block: '', barangay: '', address: '', subdivisionBuilding: '',
  cityMunicipality: FIXED_MUNICIPALITY, provinceState: FIXED_PROVINCE, postalCode: FIXED_POSTAL_CODE,
  experience: '', skills: [], field: '',
  preferredPosition: '', preferredLocation: '',
}

const PROFILE_TABS = [
  { value: 'personal', label: 'Personal', title: 'Personal & contact details', description: 'Use the information employers need to reach you.' },
  { value: 'address', label: 'Address', title: 'Address', description: 'Where employers and PESO can reach you.' },
  { value: 'skills', label: 'Skills & experience', title: 'Skills, field & work experience', description: 'These details power simple, transparent skill matching.' },
  { value: 'education', label: 'Education', title: 'Education history', description: 'Your schools, attainment, and graduation details.' },
  { value: 'resumes', label: 'My resumes', title: 'My resume', description: 'Upload the PDF or DOCX employers will see with your applications.' },
  { value: 'account', label: 'Account settings', title: 'Account settings', description: 'Manage your account preferences, privacy, and password.' },
]

const ACCOUNT_SETTINGS_SECTIONS = new Set([
  'account-overview',
  'notification-preferences',
  'privacy',
  'password-settings',
])

// ADR-062: the portal serves Santa Maria, Bulacan only, so both address
// selects are fixed. Their form values stay populated for the save payload.
function formFromUser(user) {
  if (!user) return { ...EMPTY_FORM, skills: [] }
  return {
    name: titleCase(user.full_name || buildFullName(user.first_name, user.middle_name, user.last_name, user.suffix)),
    firstName: titleCase(user.first_name),
    middleName: titleCase(user.middle_name),
    lastName: titleCase(user.last_name),
    suffix: titleCase(user.suffix),
    phone: user.phone || '',
    headline: user.headline || '',
    birthdate: user.birthdate || '',
    nationality: user.nationality || 'Filipino',
    employmentStatus: user.employment_status || '',
    lot: titleCase(user.lot),
    block: titleCase(user.block),
    barangay: titleCase(user.barangay_district),
    address: titleCase(user.street_address),
    subdivisionBuilding: titleCase(user.subdivision_building),
    cityMunicipality: FIXED_MUNICIPALITY,
    provinceState: FIXED_PROVINCE,
    postalCode: FIXED_POSTAL_CODE,
    experience: user.experience_summary || '',
    skills: Array.isArray(user.skills) ? [...user.skills] : splitList(user.skills),
    field: user.field || '',
    preferredPosition: user.preferred_position || '',
    preferredLocation: user.preferred_location || '',
  }
}

function ResumeActions({ resume, onReplace, onDelete }) {
  const [busy, setBusy] = useState('')
  // Fetch on demand: prefetching the file would download it just to render links.
  async function open(kind) {
    setBusy(kind)
    // Open the tab inside the click gesture so the popup blocker allows it.
    const tab = kind === 'view' ? window.open('', '_blank') : null
    if (tab) tab.opener = null
    try {
      const url = await signedUrl('resumes', resume.file_path)
      if (kind === 'view') {
        if (tab) tab.location.href = url
      } else {
        const a = document.createElement('a')
        a.href = url
        a.download = resume.file_name
        a.rel = 'noopener'
        document.body.appendChild(a)
        a.click()
        a.remove()
      }
      // Do not revoke: the URL is handed to a new tab that outlives this
      // component. The browser cleans up on navigation.
    } catch {
      tab?.close()
    } finally {
      setBusy('')
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Actions for ${resume.file_name}`}
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={Boolean(busy)} onClick={() => open('view')}>
          {busy === 'view' ? 'Opening…' : 'View'}<span className="sr-only"> (opens in new tab)</span>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={Boolean(busy)} onClick={() => open('download')}>
          {busy === 'download' ? 'Preparing…' : 'Download'}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onReplace}>Replace</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          <Trash2 />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Profile() {
  const { user, refreshUser } = useAuth()
  const { hash } = useLocation()
  const navigate = useNavigate()
  const userId = user?.id
  const [error, setError] = useState('')
  const [toast, setToast] = useState(null)
  const closeToast = useCallback(() => setToast(null), [])
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState(() => formFromUser(user))
  // ponytail: literal snapshot of the loaded/submitted form — retyping a value with
  // different capitalization than the load still counts as an edit (harmless no-op save).
  const [pristine, setPristine] = useState(() => JSON.stringify(formFromUser(user)))
  const dirty = JSON.stringify(form) !== pristine
  const [errors, setErrors] = useState({})
  const [avatarUrl, setAvatarUrl] = useState(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoStatus, setPhotoStatus] = useState('')
  const [photoError, setPhotoError] = useState('')
  const [photoActionsOpen, setPhotoActionsOpen] = useState(false)
  const [cropFile, setCropFile] = useState(null)
  const photoActionsRef = useRef(null)
  const [resumes, setResumes] = useState([])
  const [resumeBusy, setResumeBusy] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [pendingDelete, setPendingDelete] = useState(null)
  const [educationList, setEducationList] = useState([])
  const [educationLoading, setEducationLoading] = useState(true)
  const [educationLoadError, setEducationLoadError] = useState('')
  const [employmentList, setEmploymentList] = useState([])
  const [employmentLoading, setEmploymentLoading] = useState(true)
  const [employmentLoadError, setEmploymentLoadError] = useState('')
  const [eduForm, setEduForm] = useState({ level: '', school: '', field: '', year: '', studying: false })
  const [eduError, setEduError] = useState('')
  const [eduSaving, setEduSaving] = useState(false)
  const [tab, setTab] = useState('personal')
  const activeTab = ACCOUNT_SETTINGS_SECTIONS.has(hash.slice(1)) ? 'account' : tab
  const skillVocabulary = useVocabulary('skill')

  useEffect(() => {
    if (!userId) return
    let live = true
    listResumes()
      .then((rows) => { if (live) setResumes(rows || []) })
      // The tab falls back to its empty state; an upload retries the load.
      .catch(() => { /* unavailable */ })
    listEducation()
      .then((rows) => { if (live) setEducationList(rows || []) })
      .catch((err) => { if (live) setEducationLoadError(err.message || 'Failed to load education history') })
      .finally(() => { if (live) setEducationLoading(false) })
    listEmployment()
      .then((rows) => { if (live) setEmploymentList(rows || []) })
      .catch((err) => { if (live) setEmploymentLoadError(err.message || 'Failed to load employment history') })
      .finally(() => { if (live) setEmploymentLoading(false) })
    return () => { live = false }
  }, [userId])

  // One object URL at a time: whichever path loads a photo (page load, upload,
  // remove) revokes the previous blob and publishes the new one.
  const avatarObjectUrl = useRef('')
  const showAvatar = useCallback((url) => {
    if (avatarObjectUrl.current) URL.revokeObjectURL(avatarObjectUrl.current)
    avatarObjectUrl.current = url || ''
    setAvatarUrl(url || null)
  }, [])

  // Load the saved avatar as an object URL (the endpoint needs the bearer
  // token, so <img src> cannot point at it directly). A photo-less profile
  // makes no request (the API reports has_avatar).
  useEffect(() => {
    if (!userId || user?.has_avatar === false) return undefined
    let live = true
    fetchAvatarObjectUrl(userId)
      .then((url) => {
        if (!url) return
        if (live) showAvatar(url)
        else URL.revokeObjectURL(url)
      })
      .catch(() => { /* unavailable */ })
    return () => { live = false }
  }, [userId, user?.has_avatar, showAvatar])

  useEffect(() => () => { if (avatarObjectUrl.current) URL.revokeObjectURL(avatarObjectUrl.current) }, [])

  useEffect(() => {
    if (!photoActionsOpen) return
    function closeOnOutsideClick(event) {
      if (!photoActionsRef.current?.contains(event.target)) setPhotoActionsOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [photoActionsOpen])

  // A failed save replaces the form with the inline error, so the toast has to
  // render in this branch too.
  if (error) {
    return (
      <>
        <InlineError message={error} />
        <Toast message={toast?.message} variant={toast?.variant} onClose={closeToast} />
      </>
    )
  }

  // Skills are free-text chips; PESO's list only supplies canonical casing for
  // the values it lists. Unlisted chips are shown and saved as typed.
  const skillByLower = new Map(skillVocabulary.values.map((entry) => [String(entry).toLowerCase(), entry]))
  const skillChips = form.skills.map((chip) => skillByLower.get(String(chip).toLowerCase()) ?? chip)
  // Edit-view capitalization: show names/addresses title-cased while the form
  // state (and the submitted lowercase value) stays raw.
  const show = (key) => titleCase(form[key])
  // ADR-058: disable only the name fields while the 30-day window is open.
  const nameLockHelp = nameChangeLockHelp(user?.name_changed_at)
  // A stored barangay the official list no longer carries stays selectable so
  // opening the page cannot silently blank the saved address.
  const barangays = show('barangay') && !SANTA_MARIA_BARANGAYS.includes(show('barangay'))
    ? [...SANTA_MARIA_BARANGAYS, show('barangay')]
    : SANTA_MARIA_BARANGAYS
  // Same rule for nationality: a stored value outside the curated list stays
  // selectable instead of silently blanking.
  const nationalities = form.nationality && !NATIONALITIES.includes(form.nationality)
    ? [...NATIONALITIES, form.nationality]
    : NATIONALITIES
  const currentEducation = educationList.find((education) => education.end_year === null)
  const educationStatus = currentEducation
    ? `Currently studying — ${titleCase(currentEducation.level)}`
    : educationList.length
      ? `Completed — ${titleCase(educationList[0].level)}`
      : 'No education history added'
  // Current roles first, then most recent start date. Never touch the fetched array.
  const systemEmployment = [...employmentList].sort((a, b) => (
    Number(isCurrentEmployment(b)) - Number(isCurrentEmployment(a))
    || String(b.start_date || '').localeCompare(String(a.start_date || ''))
  ))
  function setField(name, value) {
    const next = NAME_FIELDS.has(name) ? sanitizeName(value, NAME_FIELDS.get(name)) : value
    setForm((previous) => ({ ...previous, [name]: next }))
    setErrors((previous) => ({ ...previous, [name]: undefined }))
  }

  // TagField emits the raw chip; swap in the vocabulary's casing when it knows it.
  function updateSkills(chips) {
    setField('skills', chips.map((chip) => skillByLower.get(String(chip).toLowerCase()) ?? chip))
  }

  function validate() {
    const next = {}
    // ADR-058: while the 30-day lock is open the name fields are disabled, so the
    // stored values are unchanged and not the user's to fix — never re-validate them.
    if (!nameLockHelp) {
      // Two name modes, matching the save: split names win when any part is set.
      const hasNameParts = [form.firstName, form.middleName, form.lastName, form.suffix]
        .some((part) => String(part || '').trim())
      if (hasNameParts) {
        if (!form.firstName.trim()) next.firstName = 'Enter your first name.'
        else if (nameError(form.firstName)) next.firstName = nameError(form.firstName)
        if (!form.lastName.trim()) next.lastName = 'Enter your last name.'
        else if (nameError(form.lastName)) next.lastName = nameError(form.lastName)
        if (nameError(form.middleName, true)) next.middleName = nameError(form.middleName, true)
        if (nameError(form.suffix, true)) next.suffix = nameError(form.suffix, true)
      } else if (form.name.trim().length < 3) {
        next.name = 'Enter your full name.'
      } else if (nameError(form.name, true)) {
        next.name = nameError(form.name, true)
      }
    }
    if (!isValidPhone(form.phone)) next.phone = PHONE_ERROR
    if (!form.birthdate) next.birthdate = 'Enter your birthday.'
    if (!form.nationality.trim()) next.nationality = 'Enter your nationality.'
    if (!form.employmentStatus) next.employmentStatus = 'Choose your employment status.'
    if (!form.barangay) next.barangay = 'Choose your barangay.'
    if (form.address.trim().length < 5) next.address = 'Enter your address.'
    if (!form.cityMunicipality) next.cityMunicipality = 'Choose your city / municipality.'
    if (!form.provinceState) next.provinceState = 'Choose your province.'
    if (!educationLoading && !educationLoadError && !educationList.length) next.education = 'Add your education history.'
    if (!skillChips.length) next.skills = 'Add at least one skill.'
    setErrors(next)
    if (Object.keys(next).length) {
      // Show the tab that owns the first error so its message is not hidden.
      setTab(
        next.name || next.firstName || next.middleName || next.lastName || next.suffix || next.phone || next.birthdate || next.nationality || next.employmentStatus ? 'personal'
          : next.barangay || next.address || next.cityMunicipality || next.provinceState ? 'address'
            : next.skills ? 'skills'
              : 'education',
      )
    }
    return Object.keys(next).length === 0
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setToast(null)
    if (!validate()) return
    // Optimistic: confirm as soon as the save starts; the catch swaps in the
    // error toast if a request fails.
    setToast({ message: 'Changes saved', variant: 'success' })
    setSaving(true)
    try {
      const hasComponents = [form.firstName, form.middleName, form.lastName, form.suffix].some((v) => String(v || '').trim())
      const phone = normalizePhone(form.phone)
      const submitted = { ...form, phone }
      const patch = {
        phone,
        headline: form.headline.trim(),
        birthdate: form.birthdate || null,
        nationality: form.nationality.trim(),
        employment_status: form.employmentStatus || null,
        lot: form.lot.trim() || null,
        block: form.block.trim() || null,
        barangay_district: form.barangay,
        street_address: form.address.trim(),
        subdivision_building: form.subdivisionBuilding.trim() || null,
        city_municipality: form.cityMunicipality.trim() || null,
        province_state: form.provinceState.trim() || null,
        postal_code: form.postalCode.trim() || null,
        experience_summary: form.experience.trim(),
        field: form.field || null,
        preferred_position: form.preferredPosition.trim() || null,
        preferred_location: form.preferredLocation.trim() || null,
        skills: skillChips,
      }
      // ADR-058: locked name fields are disabled and unchanged — omit them (and
      // full_name) so a pre-rule stored value cannot 400 an unrelated save.
      if (!nameLockHelp) {
        if (hasComponents) {
          patch.first_name = form.firstName.trim().toLowerCase()
          patch.middle_name = form.middleName.trim().toLowerCase()
          patch.last_name = form.lastName.trim().toLowerCase()
          patch.suffix = form.suffix.trim().toLowerCase()
        } else {
          patch.full_name = form.name.trim()
        }
      }
      await updateProfile(user.id, patch)
      if (refreshUser) await refreshUser(user)
      setForm((previous) => ({ ...previous, phone }))
      setPristine(JSON.stringify(submitted))
    } catch (err) {
      setError(err.message || 'Failed to save profile')
      setToast({ message: 'Changes not saved', variant: 'error' })
    } finally {
      setSaving(false)
    }
  }

  async function handleAddEducation(event) {
    event?.preventDefault?.()
    const eduError = (!eduForm.level.trim() || !eduForm.school.trim())
      ? 'Please select a level and enter a school name.'
      : (!eduForm.studying && !/^\d{4}$/.test(eduForm.year.trim()) ? 'Graduation year must be a 4-digit year.' : '')
    if (eduError) { setEduError(eduError); return }
    setEduSaving(true)
    setEduError('')
    try {
      const created = await addEducation({
        level: eduForm.level.trim(),
        school: eduForm.school.trim(),
        field: eduForm.field.trim() || null,
        end_year: eduForm.studying ? null : Number(eduForm.year.trim()),
      })
      setEducationList((prev) => [created, ...prev])
      setEduForm({ level: '', school: '', field: '', year: '', studying: false })
    } catch (err) {
      setEduError(err.message || 'Failed to add education')
    } finally {
      setEduSaving(false)
    }
  }

  async function handleRemoveEducation(id) {
    try {
      await removeEducation(id)
      setEducationList((prev) => prev.filter((e) => e.id !== id))
    } catch (err) {
      setError(err.message || 'Failed to remove education')
    }
  }

  function handleTabChange(nextTab) {
    setTab(nextTab)
    if (ACCOUNT_SETTINGS_SECTIONS.has(hash.slice(1))) navigate('/job-seeker/profile', { replace: true })
  }

  // Selecting a file uploads it immediately — no staged draft.
  async function pickResume(file) {
    if (!file) return
    const validationError = validateFile(file)
    if (validationError) { setUploadError(validationError); return }
    setUploadError('')
    setResumeBusy(true)
    try {
      await uploadResume(file)
      setResumes(await listResumes())
    } catch (err) {
      setUploadError(err.message || 'Failed to upload resume')
    } finally {
      setResumeBusy(false)
    }
  }

  function handleResumePick(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    pickResume(file)
  }

  async function handleDeleteResume() {
    setResumeBusy(true)
    try {
      await deleteResume(pendingDelete.id)
      setResumes(await listResumes())
    } catch (err) {
      setUploadError(err.message || 'Failed to delete resume')
    } finally {
      setPendingDelete(null)
      setResumeBusy(false)
    }
  }

  function handlePicture(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPhotoError('')
    setPhotoStatus('')
    try {
      validateImageFile(file)
      setCropFile(file)
    } catch (err) {
      setPhotoError(err.message || 'Could not use that image')
    }
  }

  async function handleCropConfirm(croppedFile) {
    setCropFile(null)
    setPhotoBusy(true)
    try {
      await uploadAvatar(croppedFile) // resized client-side, bytes persisted in Postgres
      if (refreshUser) await refreshUser(user)
      showAvatar(await fetchAvatarObjectUrl(userId))
      setPhotoStatus('Photo saved.')
    } catch (err) {
      setPhotoError(err.message || 'Could not save the photo')
    } finally {
      setPhotoBusy(false)
    }
  }

  function openPicturePicker() {
    document.getElementById('profile-picture')?.click()
    setPhotoActionsOpen(false)
  }

  async function handleRemovePicture() {
    setPhotoError('')
    setPhotoStatus('')
    setPhotoBusy(true)
    try {
      await removeAvatar()
      if (refreshUser) await refreshUser(user)
      showAvatar(null)
      setPhotoStatus('Photo removed.')
      setPhotoActionsOpen(false)
    } catch (err) {
      setPhotoError(err.message || 'Could not remove the photo')
    } finally {
      setPhotoBusy(false)
    }
  }

  return (
    <>
      <TabbedProfileLayout
        pageTitle="Your story, your next step."
        pageDescription="Give local employers a clear picture of your experience and the skills you bring."
        tabs={PROFILE_TABS}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onSubmit={handleSubmit}
        saving={saving}
        saveLabel="Save my profile"
        savingLabel="Saving…"
        showSave={dirty && activeTab !== 'account' && activeTab !== 'resumes'}
        saveHint="Changes are saved to your JobLinked account."
        sidebar={<PrivacyPanel />}
      >
            <TabsContent value="personal">
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border bg-muted/30 p-3">
              <div ref={photoActionsRef} className="group relative size-30 shrink-0">
                <div className="flex size-full items-center justify-center overflow-hidden rounded-full bg-primary/10 text-primary">
                  {avatarUrl ? <img src={avatarUrl} alt="Profile picture" className="size-full object-cover" /> : <UserRound className="size-12" />}
                </div>
                <div className={`absolute inset-0 flex items-center justify-center gap-2 rounded-full bg-black/50 transition-opacity ${photoActionsOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
                  {!photoActionsOpen ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Profile picture settings"
                      aria-expanded={photoActionsOpen}
                      disabled={photoBusy}
                      className="text-white hover:bg-white/20 hover:text-white"
                      onClick={() => setPhotoActionsOpen(true)}
                    >
                      <Settings2 className="size-4" />
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={avatarUrl ? 'Edit profile picture' : 'Add profile picture'}
                        disabled={photoBusy}
                        className="text-white hover:bg-white/20 hover:text-white"
                        onClick={openPicturePicker}
                      >
                        <ImagePlus className="size-4" />
                      </Button>
                      {avatarUrl && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Remove profile picture"
                          disabled={photoBusy}
                          className="text-white hover:bg-white/20 hover:text-white"
                          onClick={handleRemovePicture}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <label htmlFor="profile-picture" className="text-sm font-semibold text-foreground">Profile Picture</label>
                <p className="text-xs leading-5 text-muted-foreground">Upload a clear face photo. It is saved to your account and stays after refresh.</p>
                <input id="profile-picture" type="file" accept="image/png,image/jpeg,image/webp" disabled={photoBusy} className="sr-only" onChange={handlePicture} />
                {photoBusy && <p role="status" className="text-xs text-muted-foreground">Uploading…</p>}
                {photoStatus && !photoBusy && <p role="status" className="text-xs font-medium text-success">{photoStatus}</p>}
                {photoError && <p role="alert" className="text-xs text-destructive">{photoError}</p>}
              </div>
            </div>
            <div className="flex flex-col gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Full Name" required value={show('name')} onChange={(event) => setField('name', event.target.value)} error={errors.name} disabled={Boolean(nameLockHelp)} help={nameLockHelp || undefined} />
                <TextField
                  label="Contact Number"
                  required
                  type="tel"
                  prefix="+63"
                  inputMode="numeric"
                  value={formatPhoneDisplay(form.phone)}
                  onChange={(event) => {
                    const next = withPrefix(event.target.value)
                    setForm((previous) => ({ ...previous, phone: next }))
                    // Keep an existing error only while the edited value is still invalid.
                    setErrors((previous) => (previous.phone && isValidPhone(next) ? { ...previous, phone: undefined } : previous))
                  }}
                  onBlur={() => {
                    const next = normalizePhone(form.phone)
                    setForm((previous) => ({ ...previous, phone: next }))
                    setErrors((previous) => ({ ...previous, phone: next && !isValidPhone(next) ? PHONE_ERROR : undefined }))
                  }}
                  error={errors.phone}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="First Name" required placeholder="e.g. Juan" value={show('firstName')} onChange={(event) => setField('firstName', event.target.value)} error={errors.firstName} disabled={Boolean(nameLockHelp)} help={nameLockHelp || undefined} />
                <TextField label="Middle Name" placeholder="e.g. Santos" value={show('middleName')} onChange={(event) => setField('middleName', event.target.value)} error={errors.middleName} disabled={Boolean(nameLockHelp)} help={nameLockHelp || undefined} />
                <TextField label="Last Name" required placeholder="e.g. Dela Cruz" value={show('lastName')} onChange={(event) => setField('lastName', event.target.value)} error={errors.lastName} disabled={Boolean(nameLockHelp)} help={nameLockHelp || undefined} />
                <TextField label="Suffix" placeholder="e.g. Jr., Sr., III" value={show('suffix')} onChange={(event) => setField('suffix', event.target.value)} error={errors.suffix} disabled={Boolean(nameLockHelp)} help={nameLockHelp || undefined} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Birthday" required type="date" max={new Date().toISOString().slice(0, 10)} value={form.birthdate} onChange={(event) => setField('birthdate', event.target.value)} error={errors.birthdate} />
                <SelectField label="Nationality" required placeholder="Select nationality" options={nationalities} value={form.nationality} onChange={(event) => setField('nationality', event.target.value)} error={errors.nationality} />
                <SelectField label="Employment Status" required placeholder="Select status" options={['Employed','Unemployed','Underemployed','Fresh Graduate','Student']} value={form.employmentStatus} onChange={(event) => setField('employmentStatus', event.target.value)} error={errors.employmentStatus} />
              </div>
              <TextField label="Professional Headline" value={form.headline} onChange={(event) => setField('headline', event.target.value)} />
            </div>
          </div>
            </TabsContent>
            <TabsContent value="address">
            <div className="flex flex-col gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Lot" inputMode="numeric" value={show('lot')} onChange={(event) => setField('lot', event.target.value.replace(/\D/g, ''))} />
                <TextField label="Block" inputMode="numeric" value={show('block')} onChange={(event) => setField('block', event.target.value.replace(/\D/g, ''))} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Street or Local Address" required value={show('address')} onChange={(event) => setField('address', event.target.value)} error={errors.address} />
                <TextField label="Subdivision / Village / Building" value={show('subdivisionBuilding')} onChange={(event) => setField('subdivisionBuilding', event.target.value)} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="Barangay" required placeholder="Select barangay" options={barangays} value={show('barangay')} onChange={(event) => setField('barangay', event.target.value)} error={errors.barangay} />
                <SelectField label="City / Municipality" id="cityMunicipality" options={[FIXED_MUNICIPALITY]} value={FIXED_MUNICIPALITY} disabled />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="Province" id="provinceState" options={[FIXED_PROVINCE]} value={FIXED_PROVINCE} disabled />
                <TextField label="Postal Code" value={FIXED_POSTAL_CODE} disabled className="form-select disabled:bg-background" />
              </div>
            </div>
            </TabsContent>
            <TabsContent value="skills">
            <div className="flex flex-col gap-4">
              <VocabularyPicker
                id="profile-field"
                label="Field"
                category="job_field"
                multiple={false}
                value={form.field}
                onChange={(value) => setField('field', value)}
                help="Your main line of work. Optional — pick “Not set” to leave it blank."
              />
              <div className="grid gap-4 md:grid-cols-2">
                <TagField
                  tile
                  label="Preferred Jobs"
                  value={form.preferredPosition}
                  onChange={(value) => setField('preferredPosition', value)}
                  placeholder="Type a role and press Enter"
                  help="The roles you want to be matched with."
                />
                <VocabularyPicker
                  id="profile-preferred-locations"
                  tile
                  label="Preferred Locations"
                  options={SANTA_MARIA_BARANGAYS}
                  max={SANTA_MARIA_BARANGAYS.length}
                  value={form.preferredLocation}
                  onChange={(values) => setField('preferredLocation', values.join(', '))}
                  help="The places where you are willing to work."
                />
                <div className="flex flex-col gap-1">
                  <TagField
                    tile
                    label="Your Skills"
                    value={skillChips}
                    onChange={updateSkills}
                    suggestions={skillVocabulary.values}
                    max={20}
                    required
                    placeholder="Type a skill and press Enter"
                    help="Start typing to see matching skills from PESO's list; press Enter to add."
                    error={errors.skills}
                  />
                  {skillVocabulary.loading && <p role="status" className="text-xs text-muted-foreground">Loading skills…</p>}
                  {skillVocabulary.error && (
                    <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
                      <span>{skillVocabulary.error}</span>
                      <Button type="button" variant="outline" size="sm" onClick={skillVocabulary.reload}>Retry</Button>
                    </p>
                  )}
                </div>
                <TagField tile label="Work Experience" value={form.experience} onChange={(value) => setField('experience', value)} placeholder="Type a role or experience and press Enter" help="Add internships, volunteer work, or previous roles as separate tags." />
              </div>
              <section aria-labelledby="employment-through-joblinked" className="rounded-lg border p-4">
                <h3 id="employment-through-joblinked" className="text-sm font-semibold text-foreground">Employment through JobLinked</h3>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">Positions confirmed through the system. Read-only.</p>
                {employmentLoading && (
                  <p role="status" className="mt-3 text-xs text-muted-foreground">Loading employment records…</p>
                )}
                {employmentLoadError && (
                  <p role="alert" className="mt-3 text-xs text-destructive">{employmentLoadError}</p>
                )}
                {!employmentLoading && !employmentLoadError && (
                  systemEmployment.length ? (
                    <ul className="mt-3 flex flex-col gap-3">
                      {systemEmployment.map((record) => {
                        const current = isCurrentEmployment(record)
                        return (
                          <li key={record.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3 text-sm">
                            <div className="min-w-0">
                              <p className="font-medium">{record.position || '—'}</p>
                              <p className="text-xs text-muted-foreground">{record.employer_name || '—'}</p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {formatDate(record.start_date)} – {current ? 'Present' : formatDate(record.end_date)}
                              </p>
                            </div>
                            <StatusBadge status={current ? 'Active' : 'Separated'} />
                          </li>
                        )
                      })}
                    </ul>
                  ) : (
                    <div className="mt-3">
                      <EmptyState
                        title="No system-recorded employment yet."
                        description="When an employer confirms your hire through JobLinked, the role appears here."
                      />
                    </div>
                  )
                )}
              </section>
            </div>
            </TabsContent>
            <TabsContent value="education">
            <div className="rounded-lg border p-3">
              <p className="text-xs font-medium text-muted-foreground">Education Status</p>
              <p role="status" className="mt-1 text-sm">
                {educationLoading ? 'Loading…' : educationLoadError ? 'Education history unavailable' : educationStatus}
              </p>
              {educationLoadError && <p role="alert" className="mt-1 text-xs text-danger">{educationLoadError}</p>}
              {errors.education && <p className="mt-1 text-xs text-danger">{errors.education}</p>}
              <ul className="mt-3 flex flex-col gap-3">
                {educationList.map((edu) => (
                  <li key={edu.id} className="flex items-center justify-between rounded-xl border p-3 text-sm">
                    <div>
                      <p className="font-medium">{titleCase(edu.school)} — {titleCase(edu.level)}</p>
                      <p className="text-xs text-muted-foreground">{[edu.field, edu.end_year ? `Graduated ${edu.end_year}` : (edu.end_year === null ? 'Currently studying' : '')].filter(Boolean).join(' · ')}</p>
                    </div>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove education" className="text-muted-foreground transition-colors hover:text-destructive" onClick={() => handleRemoveEducation(edu.id)}><Trash2 className="size-4" /></Button>
                  </li>
                ))}
                {educationList.length === 0 && <p className="text-xs text-muted-foreground">No education records yet.</p>}
              </ul>
              <div className="mt-3 flex flex-col gap-3">
                <h3 className="text-sm font-semibold text-foreground">Add Educational Background</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <SelectField label="Level" required placeholder="Education level" options={EDUCATION_LEVELS} value={eduForm.level} onChange={(e) => setEduForm((p) => ({ ...p, level: e.target.value }))} />
                  <TextField label="School" required value={eduForm.school} onChange={(e) => setEduForm((p) => ({ ...p, school: e.target.value }))} />
                  <TextField label="Field / Course" value={eduForm.field} onChange={(e) => setEduForm((p) => ({ ...p, field: e.target.value }))} />
                  <TextField label="Graduation Year" required={!eduForm.studying} placeholder="e.g. 2024" value={eduForm.year} disabled={eduForm.studying} onChange={(e) => setEduForm((p) => ({ ...p, year: e.target.value }))} />
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={eduForm.studying} onChange={(e) => setEduForm((p) => ({ ...p, studying: e.target.checked, year: e.target.checked ? '' : p.year }))} />
                  Currently Studying Here
                </label>
                {eduError && <p className="text-xs text-danger">{eduError}</p>}
                <Button type="button" disabled={eduSaving} onClick={handleAddEducation}>{eduSaving ? 'Adding…' : 'Add education'}</Button>
              </div>
            </div>
            </TabsContent>
            <TabsContent value="resumes">
              <div className="flex flex-col gap-4">
                <Notice title="Your resume stays private">
                  Only you, authorized PESO personnel, and employers you have applied to can open your resume.
                </Notice>
                {resumes[0] ? (
                  <ul className="flex flex-col gap-4">
                    <li className="rounded-xl border p-4" key={resumes[0].id}>
                      <div className="flex items-start gap-3">
                        <span className="soft-icon"><FileText className="size-5" /></span>
                        <div className="min-w-0 flex-1">
                          <h2 className="break-all text-sm font-medium">{resumes[0].file_name}</h2>
                          <p className="mt-2 text-xs text-muted-foreground">
                            Added {formatDate(resumes[0].uploaded_at)}
                          </p>
                        </div>
                        <div className="shrink-0">
                          <ResumeActions
                            resume={resumes[0]}
                            onReplace={() => document.getElementById('resume-upload')?.click()}
                            onDelete={() => setPendingDelete(resumes[0])}
                          />
                        </div>
                      </div>
                    </li>
                  </ul>
                ) : (
                  <EmptyState title="No resume added." description="Add a PDF, DOC, or DOCX file up to 5 MB." />
                )}
                <Field>
                  <FieldLabel htmlFor="resume-upload">Choose a resume</FieldLabel>
                  <Input
                    id="resume-upload"
                    type="file"
                    accept=".pdf,.doc,.docx"
                    disabled={resumeBusy}
                    aria-invalid={Boolean(uploadError)}
                    onChange={handleResumePick}
                  />
                  <FieldDescription>PDF up to 2 MB · DOC or DOCX up to 5 MB.</FieldDescription>
                  {resumeBusy && <p role="status" className="text-xs text-muted-foreground">Uploading…</p>}
                  {uploadError && <p role="alert" className="text-xs text-destructive">{uploadError}</p>}
                </Field>
                <p className="text-xs leading-6 text-muted-foreground">
                  Replacing or deleting your resume updates what employers see for your applications.
                </p>
              </div>
            </TabsContent>
            <TabsContent value="account">
              <AccountSettings embedded showPrivacy={false} aside={<SessionsPanel />}>
                <ChangePassword embedded />
                <MfaPanel />
              </AccountSettings>
            </TabsContent>
      </TabbedProfileLayout>

      <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => { if (!open) setPendingDelete(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete resume</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this resume? Employers you applied to will no longer see it.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPendingDelete(null)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={resumeBusy} onClick={handleDeleteResume}>Delete</Button>
          </div>
        </DialogContent>
      </Dialog>

      {cropFile && (
        <ImageCropModal
          file={cropFile}
          title="Crop profile picture"
          onCancel={() => setCropFile(null)}
          onConfirm={handleCropConfirm}
        />
      )}

      <Toast message={toast?.message} variant={toast?.variant} onClose={closeToast} />
    </>
  )
}

export default Profile
