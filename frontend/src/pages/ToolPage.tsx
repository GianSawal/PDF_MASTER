import { Suspense } from 'react'
import { Link } from 'react-router'
import { ToolIcon } from '../components/ToolIcon'
import type { Tool } from '../tools/registry'

export default function ToolPage({ tool }: { tool: Tool }) {
  return (
    <>
      <title>{`${tool.name} · Office PDF Toolkit`}</title>
      <Link to="/" className="text-sm text-slate-600 hover:text-accent">
        ← All tools
      </Link>
      <header className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="flex size-11 items-center justify-center rounded-lg bg-accent-soft text-accent">
          <ToolIcon path={tool.icon} />
        </span>
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{tool.name}</h1>
          <p className="text-slate-600">{tool.description}</p>
        </div>
        <LocalBadge />
      </header>
      <div className="mt-8">
        <Suspense fallback={<p className="text-slate-600" role="status">Loading tool…</p>}>
          <tool.Component />
        </Suspense>
      </div>
    </>
  )
}

export function LocalBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft/50 px-3 py-1 text-sm text-accent">
      <ToolIcon path="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6z" className="size-4" />
      Processed on this device
    </span>
  )
}
