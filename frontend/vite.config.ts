/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// Vitest on Windows breaks ("failed to find the current suite") when the project path has a
// lowercase drive letter (e.g. d:\ from some terminals). Normalize it.
const root = fileURLToPath(new URL('.', import.meta.url)).replace(/^[a-z]:/, (d) => d.toUpperCase())

export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  // Pre-bundle libraries that are only imported by lazy tool routes, so dev doesn't reload mid-session.
  optimizeDeps: { include: ['pdfjs-dist', 'pdf-lib', 'fflate'] },
  test: { include: ['src/**/*.test.ts'] },
})
