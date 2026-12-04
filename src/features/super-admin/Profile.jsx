import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { TabsContent } from '@/components/ui/tabs'
import useAuth from '@/shared/hooks/useAuth'
import { updateProfile } from '@/shared/services/auth'
import ChangePassword from '@/shared/components/ChangePassword'
import EmailChangePanel from '@/shared/components/EmailChangePanel'
import AccountSettings, { PrivacyPanel } from '@/shared/components/AccountSettings'
import MfaPanel from '@/shared/components/MfaPanel'
import SessionsPanel from '@/shared/components/SessionsPanel'
import TabbedProfileLayout from '@/shared/components/TabbedProfileLayout'
import { Panel, TextField } from '@/shared/components/design'
import { ROLE_LABELS } from '@/shared/constants'
import { nameChangeLockHelp, nameError, sanitizeName } from '@/shared/utils/names'
import { titleCase } from '@/shared/utils/titleCase'

const PROFILE_TABS = [
  { value: 'account', label: 'Personal', title: 'Account details', description: 'Your profile information and administrator access.' },
  { value: 'security', label: 'Account settings', title: 'Security & access', description: 'Password, sessions, and multi-factor authentication.' },
]

// A period is part of the value in these two fields only (Jr., M.).
const PERIOD_NAME_FIELDS = new Set(['middleName', 'suffix'])

export default function Profile() {
  const { user, refreshUser } = useAuth() || {}
  const [activeTab, setActiveTab] = useState('account')
  const [firstName, setFirstName] = useState(titleCase(user?.first_name))
  const [middleName, setMiddleName] = useState(titleCase(user?.middle_name))
  const [lastName, setLastName] = useState(titleCase(user?.last_name))
  const [suffix, setSuffix] = useState(titleCase(user?.suffix))
  // ponytail: literal snapshot of the loaded/submitted names — retyping a value with
  // different capitalization than the load still counts as an edit (harmless no-op save).
  const [pristine, setPristine] = useState(() => ({
    firstName: titleCase(user?.first_name),
    middleName: titleCase(user?.middle_name),
    lastName: titleCase(user?.last_name),
    suffix: titleCase(user?.suffix),
  }))
  const dirty = firstName !== pristine.firstName
    || middleName !== pristine.middleName
    || lastName !== pristine.lastName
    || suffix !== pristine.suffix
  // ADR-058: the full name locks while the account's 30-day window is open.
  const nameLockHelp = nameChangeLockHelp(user?.name_changed_at)
  const [email] = useState(user?.email || '')
  const [nameErrors, setNameErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  function changeName(setter, field, value) {
    setter(sanitizeName(value, PERIOD_NAME_FIELDS.has(field)))
    // Any edit clears the field's error — an optional field may go invalid → blank.
    setNameErrors((previous) => (previous[field] ? { ...previous, [field]: '' } : previous))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const nextErrors = {}
    // ADR-058: a locked name field is disabled and unchanged, so re-validating
    // its stored value must not block the save.
    if (!nameLockHelp) {
      if (!firstName.trim()) nextErrors.firstName = 'Enter your first name.'
      else if (nameError(firstName)) nextErrors.firstName = nameError(firstName)
      if (!lastName.trim()) nextErrors.lastName = 'Enter your last name.'
      else if (nameError(lastName)) nextErrors.lastName = nameError(lastName)
      if (nameError(middleName, true)) nextErrors.middleName = nameError(middleName, true)
      if (nameError(suffix, true)) nextErrors.suffix = nameError(suffix, true)
    }
    setNameErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      const submitted = { firstName, middleName, lastName, suffix }
      const patch = {}
      // Parts are stored lowercase, and this route does not lowercase them.
      // ADR-058: the PATCH must not carry a locked name at all.
      if (!nameLockHelp) {
        patch.first_name = firstName.trim().toLowerCase()
        patch.middle_name = middleName.trim().toLowerCase()
        patch.last_name = lastName.trim().toLowerCase()
        patch.suffix = suffix.trim().toLowerCase()
      }
      await updateProfile(user.id, patch)
      await refreshUser(user)
      setPristine(submitted)
      setSaved(true)
    } catch (err) {
      setError(err.message || 'Failed to update profile.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <TabbedProfileLayout
      pageTitle="Profile management"
      pageDescription="Manage the profile details used across the JobLinked administration workspace."
      tabs={PROFILE_TABS}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onSubmit={handleSubmit}
      saving={saving}
      saveLabel="Save profile"
      savingLabel="Saving…"
      showSave={dirty && activeTab === 'account'}
      saveHint={saved ? 'Profile saved.' : 'Changes are saved to your JobLinked account.'}
      status={saved ? 'Profile saved.' : ''}
      error={error}
      sidebar={<PrivacyPanel />}
    >
      <TabsContent value="account" id="personal-details">
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="First Name"
              required
              placeholder="e.g. Juan"
              value={titleCase(firstName)}
              error={nameErrors.firstName}
              disabled={Boolean(nameLockHelp)}
              help={nameLockHelp || undefined}
              onChange={(event) => changeName(setFirstName, 'firstName', event.target.value)}
            />
            <TextField
              label="Middle Name"
              placeholder="e.g. Santos"
              value={titleCase(middleName)}
              error={nameErrors.middleName}
              disabled={Boolean(nameLockHelp)}
              help={nameLockHelp || undefined}
              onChange={(event) => changeName(setMiddleName, 'middleName', event.target.value)}
            />
            <TextField
              label="Last Name"
              required
              placeholder="e.g. Dela Cruz"
              value={titleCase(lastName)}
              error={nameErrors.lastName}
              disabled={Boolean(nameLockHelp)}
              help={nameLockHelp || undefined}
              onChange={(event) => changeName(setLastName, 'lastName', event.target.value)}
            />
            <TextField
              label="Suffix"
              placeholder="e.g. Jr., Sr., III"
              value={titleCase(suffix)}
              error={nameErrors.suffix}
              disabled={Boolean(nameLockHelp)}
              help={nameLockHelp || undefined}
              onChange={(event) => changeName(setSuffix, 'suffix', event.target.value)}
            />
          </div>
          <TextField
            id="email-address"
            label={<span>Email Address <span className="text-xs font-normal text-muted-foreground">(read only)</span></span>}
            type="email"
            disabled
            className="disabled:opacity-75 disabled:bg-input/30 disabled:cursor-default"
            value={email}
          />
          <Panel id="administrator-access" title="Administrator access" description="Your role and access level are managed by the system." action={<ShieldCheck className="size-5 text-teal" />} size="sm">
            <dl className="grid grid-cols-[100px_1fr] gap-3 text-xs">
              <dt className="text-muted-foreground">Role</dt>
              <dd className="font-medium">{ROLE_LABELS['super-admin']}</dd>
              <dt className="text-muted-foreground">Access</dt>
              <dd>Full platform administration</dd>
              <dt className="text-muted-foreground">Account ID</dt>
              <dd className="break-all">{user?.id}</dd>
            </dl>
          </Panel>

        </div>
      </TabsContent>
      <TabsContent value="security" id="security" keepMounted>
        <AccountSettings
          embedded
          showPrivacy={false}
          aside={<SessionsPanel />}
        >
          <ChangePassword embedded />
          <EmailChangePanel />
          <MfaPanel />
        </AccountSettings>
      </TabsContent>
    </TabbedProfileLayout>
  )
}
