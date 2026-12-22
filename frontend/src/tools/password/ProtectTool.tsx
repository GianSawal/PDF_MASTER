import { useState, type ReactNode } from 'react'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FileCard } from '../../components/FileCard'
import { PasswordField, ShowPassword } from '../../components/PasswordField'
import { ServiceGate } from '../../components/ServiceGate'
import { SingleFileGate } from '../../components/SingleFileGate'
import { changePassword } from '../../lib/jobs'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, outputName } from '../../lib/names'
import { PASSWORD_NOTE, passwordProblem } from '../../lib/password'

export default function ProtectTool() {
  return (
    <ServiceGate kind="protect" task="Protecting" queued={false}>
      {() => <SingleFileGate>{(source, change) => <Workspace source={source} change={change} />}</SingleFileGate>}
    </ServiceGate>
  )
}

function Workspace({ source, change }: { source: PdfSource; change: ReactNode }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [shown, setShown] = useState(false)
  const [stem, setStem] = useState(baseName(outputName(source.name, 'protected')))
  const problem = passwordProblem(password)
  const differs = again !== '' && again !== password

  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    const file = new File([source.bytes as BlobPart], source.name, { type: 'application/pdf' })
    const data = await changePassword('protect', file, password, signal, progress)
    return { name: `${baseName(stem)}.pdf`, data, type: 'application/pdf', message: 'Password added. The original file is unchanged and still opens without it.' }
  }

  return (
    <div className="flex max-w-xl flex-col gap-5">
      <FileCard
        source={source}
        change={change}
        notes={source.features.signed ? ['Digitally signed. Adding a password changes the file, so that digital signature will no longer verify.'] : []}
      />
      <div className="flex flex-col gap-3">
        <PasswordField
          id="password"
          label="Password"
          value={password}
          onChange={setPassword}
          shown={shown}
          isNew
          error={password !== '' && !!problem}
          hint={password && problem ? problem : 'At least 8 characters. Longer is safer: a few unrelated words work well.'}
        />
        <PasswordField id="password-again" label="Password again" value={again} onChange={setAgain} shown={shown} isNew error={differs} hint={differs ? 'The two passwords are different.' : undefined} />
        <ShowPassword shown={shown} onChange={setShown} />
      </div>
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
        <strong>Nobody can recover a forgotten password.</strong> Keep the original file, and send the password separately from the PDF.
      </p>
      <ExportPanel
        key={`${password}|${again}`}
        summary={PASSWORD_NOTE}
        nameLabel="Output file name"
        stem={stem}
        onStemChange={setStem}
        suffix=".pdf"
        action="Add password and download"
        blocker={problem ? 'Enter a password first.' : again !== password ? 'Enter the same password twice.' : null}
        run={run}
      />
    </div>
  )
}
