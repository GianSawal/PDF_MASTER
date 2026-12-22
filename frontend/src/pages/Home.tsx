import { useState } from 'react'
import { Link } from 'react-router'
import { ToolIcon } from '../components/ToolIcon'
import { GROUPS, searchTools } from '../tools/registry'

export default function Home() {
  const [query, setQuery] = useState('')
  const results = searchTools(query)

  return (
    <>
      <title>Office PDF Toolkit</title>
      <section className="desk-hero" data-enter>
        <div className="desk-copy">
          <h1>Your PDF<br /><span>workbench.</span></h1>
          <p>
            Merge files, split records, and put pages in order. Your documents stay on this device.
          </p>
        </div>
        <div className="paper-study" aria-hidden="true">
          <div className="folio folio-back"><span>03</span></div>
          <div className="folio folio-middle"><span>02</span></div>
          <div className="folio folio-front"><span>01</span><b>PDF</b><i /></div>
        </div>
      </section>
      <div className="directory-bar">
        <label htmlFor="tool-search">
          Find a tool
        </label>
        <input
          id="tool-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by task or tool name…"
          className="desk-search"
        />
      </div>

      <p className="sr-only" aria-live="polite">
        {results.length} {results.length === 1 ? 'tool' : 'tools'} found
      </p>

      {results.length === 0 ? (
        <p className="mt-10 text-slate-600">No tools match “{query}”. Try another word, like “merge” or “rotate”.</p>
      ) : (
        GROUPS.map((group) => {
          const tools = results.filter((t) => t.group === group)
          if (!tools.length) return null
          return (
            <section key={group} className="tool-directory" aria-labelledby={`group-${group}`}>
              <h2 id={`group-${group}`} className="text-sm font-semibold text-slate-500">
                {group}
              </h2>
              <ul className="desk-grid">
                {tools.map((t) => (
                  <li key={t.slug}>
                    <Link
                      to={`/${t.slug}`}
                      className="desk-tool"
                    >
                      <span className="desk-icon">
                        <ToolIcon path={t.icon} />
                      </span>
                      <span>
                        <span className="tool-name">{t.name}</span>
                        <span className="mt-1 block text-sm text-slate-600">{t.description}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )
        })
      )}
    </>
  )
}
