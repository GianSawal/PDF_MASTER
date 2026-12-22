import { MotionConfig, motion, useReducedMotion } from 'framer-motion'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router'
import Home from './pages/Home'
import ToolPage from './pages/ToolPage'
import { PREVIEW_TOOLS, RELEASED_TOOLS } from './tools/registry'

// Dev-only test page for shared components; tree-shaken from production builds.
const DevPlacement = import.meta.env.DEV ? lazy(() => import('./pages/DevPlacement')) : null

function Shell() {
  const location = useLocation()
  // MotionConfig skips the slide, but would still render the start offset for a frame; drop it entirely.
  const reduce = useReducedMotion()
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Skip to content
      </a>
      <header className="desk-header">
        <div className="mx-auto flex h-16 max-w-6xl items-center px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2 font-semibold text-slate-900">
            <span aria-hidden="true" className="brand-pages" />
            Office PDF Toolkit
          </Link>
        </div>
      </header>
      <motion.main
        id="main"
        key={location.pathname}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10"
      >
        <Routes>
          <Route index element={<Home />} />
          {RELEASED_TOOLS.map((t) => (
            <Route key={t.slug} path={t.slug} element={<ToolPage tool={t} />} />
          ))}
          {/* Unreleased tools: dev server, or a build made with `npm run build:preview-tools` for testing. */}
          {(import.meta.env.DEV || import.meta.env.VITE_PREVIEW_TOOLS === 'true') &&
            PREVIEW_TOOLS.map((t) => <Route key={t.slug} path={`__dev/${t.slug}`} element={<ToolPage tool={t} />} />)}
          {DevPlacement && (
            <Route
              path="__dev/placement"
              element={
                <Suspense fallback={null}>
                  <DevPlacement />
                </Suspense>
              }
            />
          )}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </motion.main>
    </div>
  )
}

function NotFound() {
  return (
    <>
      <title>Not found · Office PDF Toolkit</title>
      <h1 className="text-2xl font-semibold text-slate-900">Tool not found</h1>
      <p className="mt-2 text-slate-600">This page doesn't exist or isn't available yet.</p>
      <Link to="/" className="mt-4 inline-block text-accent underline">Back to all tools</Link>
    </>
  )
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </MotionConfig>
  )
}
