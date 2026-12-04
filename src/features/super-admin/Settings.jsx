import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import AccountSettings from '@/shared/components/AccountSettings'
import { PanelSkeleton } from '@/shared/components/Skeletons'
import { Notice, Panel } from '@/shared/components/design'
import { getLegal, updateLegal } from '@/shared/services/legal'
import useAuth from '@/shared/hooks/useAuth'
import { hasPermission } from '@/shared/lib/permissions'

// BH-26/D3: employment types and education levels are code constants plus a DB
// CHECK, not reference rows this page could change — their editors wrote data
// nothing read, so Settings only owns the legal documents now.
function LegalDocumentsSection({ disabled }) {
  const [docs, setDocs] = useState({ privacy: '', terms: '' })
  const [drafts, setDrafts] = useState({ privacy: '', terms: '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(null)
  const [messages, setMessages] = useState({ privacy: '', terms: '' })
  const [errors, setErrors] = useState({ privacy: '', terms: '' })

  useEffect(() => {
    let cancelled = false
    Promise.all([getLegal('privacy'), getLegal('terms')])
      .then(([privacy, terms]) => {
        if (cancelled) return
        setDocs({ privacy, terms })
        setDrafts({ privacy, terms })
        setLoading(false)
      })
      .catch(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  async function handleSave(key) {
    setSaving(key)
    setMessages((m) => ({ ...m, [key]: '' }))
    setErrors((e) => ({ ...e, [key]: '' }))
    try {
      const updated = await updateLegal(key, drafts[key])
      const next = (updated && typeof updated.body === 'string') ? updated.body : drafts[key]
      setDocs((d) => ({ ...d, [key]: next }))
      setDrafts((d) => ({ ...d, [key]: next }))
      setMessages((m) => ({ ...m, [key]: 'Saved.' }))
    } catch (err) {
      setErrors((e) => ({ ...e, [key]: err?.message || 'Failed to save.' }))
    } finally {
      setSaving(null)
    }
  }

  if (loading) return <PanelSkeleton lines={8} label="Loading legal documents…" />

  return (
    <>
      {disabled && <Notice warning className="mb-4">You don't have permission to edit legal documents.</Notice>}
      {['privacy', 'terms'].map((key) => {
        const title = key === 'privacy' ? 'Privacy notice' : 'Terms of use'
        const dirty = drafts[key] !== docs[key]
        return (
          <Panel key={key} id={`legal-${key}`} title={title} description="Published text shown on the public site and in the registration consent modal." className="mb-6">
            <details className="group">
              <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">Edit document</summary>
              <div className="mt-4">
                <Textarea
                  className="min-h-[20rem] font-mono text-xs"
                  value={drafts[key]}
                  onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                  disabled={disabled}
                  aria-label={`${title} body`}
                />
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Button type="button" size="sm" disabled={disabled || saving === key || !dirty} onClick={() => handleSave(key)}>
                    {saving === key ? 'Saving…' : 'Save'}
                  </Button>
                  <Link to={key === 'privacy' ? '/privacy' : '/terms'} className="text-link text-xs">View published</Link>
                  {messages[key] && <p role="status" className="text-xs text-success">{messages[key]}</p>}
                  {errors[key] && <p role="alert" className="text-xs text-destructive">{errors[key]}</p>}
                </div>
              </div>
            </details>
          </Panel>
        )
      })}
    </>
  )
}

export default function Settings() {
  const { user } = useAuth() || {}
  const canManage = hasPermission(user, 'settings.manage')

  return (
    <>
      {!canManage && <Notice warning className="mb-6">You don't have permission to manage system settings.</Notice>}
      <AccountSettings childrenBelow uniform showPrivacy={false}>
      <section id="legal-documents" aria-labelledby="legal-documents-heading">
        <div className="mb-3">
          <h2 id="legal-documents-heading" className="text-lg font-semibold tracking-tight text-navy">Legal documents</h2>
          <p className="mt-1 text-xs text-muted-foreground">Privacy notice and terms of use shown on the public site and in registration.</p>
        </div>
        <LegalDocumentsSection disabled={!canManage} />
      </section>
    </AccountSettings>
    </>
  )
}
