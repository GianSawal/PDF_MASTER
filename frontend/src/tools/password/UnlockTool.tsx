import { useState, type ReactNode } from 'react'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { PasswordField, ShowPassword } from '../../components/PasswordField'
import { PlainFileGate } from '../../components/PlainFileGate'
import { ServiceGate } from '../../components/ServiceGate'
import { changePassword } from '../../lib/jobs'
import { MAX_FILE_MB } from '../../lib/loadPdf'
import { baseName, outputName } from '../../lib/names'
import { PASSWORD_NOTE } from '../../lib/password'

const problem = (file: File) =>
  !/\.pdf$/i.test(file.name) ? "This file isn't a PDF. Choose a file that ends in .pdf." : file.size > MAX_FILE_MB * 1024 * 1024 ? `This file is larger than the ${MAX_FILE_MB} MB limit.` : null

export default function UnlockTool() {
  return (
    <ServiceGate kind="unlock" task="Unlocking" queued={false}>
      {() => <PlainFileGate kind="pdf" problem={problem}>{(file, card) => <Workspace file={file} card={card} />}</PlainFileGate>}
    </ServiceGate>
  )
}

function Workspace({ file, card }: { file: File; card: ReactNode }) {
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [stem, setStem] = useState(baseName(outputName(file.name, 'unlocked')))

  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    const data = await changePassword('unlock', file, password, signal, progress)
    return { name: `${baseName(stem)}.pdf`, data, type: 'application/pdf', message: 'Password removed. Anyone who gets this copy can open it.' }
  }

  return (
    <div className="flex max-w-xl flex-col gap-5">
      {card}
      <div className="flex flex-col gap-3">
        <PasswordField id="password" label="The PDF’s password" value={password} onChange={setPassword} shown={shown} hint="This tool can’t find or guess a password you don’t have." />
        <ShowPassword shown={shown} onChange={setShown} />
      </div>
      <p className="text-sm text-slate-600">Limits on printing, copying or editing are removed too. If the PDF is digitally signed, that signature will no longer verify.</p>
      <ExportPanel
        key={password}
        summary={PASSWORD_NOTE}
        nameLabel="Output file name"
        stem={stem}
        onStemChange={setStem}
        suffix=".pdf"
        action="Remove password and download"
        blocker={password ? null : 'Enter the password first.'}
        run={run}
      />
    </div>
  )
}
