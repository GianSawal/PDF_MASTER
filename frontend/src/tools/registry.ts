import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

export const GROUPS = ['Pages', 'Edit & Sign', 'Convert', 'Optimize & Secure'] as const
export type Group = (typeof GROUPS)[number]

export type Tool = {
  slug: string
  name: string
  description: string
  keywords: string
  group: Group
  /** Unreleased tools get no route and no directory entry. */
  released: boolean
  icon: string // SVG path, 24x24 viewBox
  Component: LazyExoticComponent<ComponentType>
}

export const TOOLS: Tool[] = [
  {
    slug: 'merge',
    name: 'Merge PDFs',
    description: 'Combine several PDFs into one file, in the order you choose.',
    keywords: 'combine join append attach supporting documents',
    group: 'Pages',
    released: true,
    icon: 'M8 3h8v6H8zM8 15h8v6H8zM12 9v6M9 12l3 3 3-3',
    Component: lazy(() => import('./merge/MergeTool')),
  },
  {
    slug: 'split',
    name: 'Split PDF',
    description: 'Pull out page ranges, or cut a PDF every N pages.',
    keywords: 'extract separate ranges divide pages',
    group: 'Pages',
    released: true,
    icon: 'M6 3h12v18H6zM3 12h18',
    Component: lazy(() => import('./split/SplitTool')),
  },
  {
    slug: 'organize',
    name: 'Organize pages',
    description: 'Reorder, rotate, delete, or duplicate pages.',
    keywords: 'reorder rotate delete duplicate arrange sort',
    group: 'Pages',
    released: true,
    icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    Component: lazy(() => import('./organize/OrganizeTool')),
  },
  {
    slug: 'compare',
    name: 'Compare PDFs',
    description: 'See what changed between two versions of a PDF: words, or how the pages look.',
    keywords: 'compare difference diff changes revision version original revised',
    group: 'Pages',
    released: true,
    icon: 'M4 4h7v16H4zM13 4h7v16h-7zM6 9h3M6 13h3M15 9h3M15 15h3',
    Component: lazy(() => import('./compare/CompareTool')),
  },
  {
    slug: 'edit-text',
    name: 'Edit text',
    description: 'Correct or delete text in a PDF, or add new text.',
    keywords: 'change fix typo reword replace insert write words type rewrite name date amount',
    group: 'Edit & Sign',
    released: true,
    icon: 'M4 5h10M9 5v14M6 19h6M18 9v10M16 9h4M16 19h4',
    Component: lazy(() => import('./edit-text/EditTextTool')),
  },
  {
    slug: 'sign',
    name: 'Add signature',
    description: 'Draw, type or upload your signature and place it on the pages.',
    keywords: 'sign signature initials autograph',
    group: 'Edit & Sign',
    released: true,
    icon: 'M4 20h16M6 16l9-9 3 3-9 9H6zM13 9l3 3',
    Component: lazy(() => import('./sign/SignTool')),
  },
  {
    slug: 'stamp',
    name: 'Add stamp',
    description: 'Stamp RECEIVED, APPROVED, FOR REVIEW, DRAFT or your own text, with the date and time if you like.',
    keywords: 'stamp received approved review draft date time mark',
    group: 'Edit & Sign',
    released: true,
    icon: 'M4 14h16v6H4zM9 14V9a3 3 0 1 1 6 0v5M7 17h10',
    Component: lazy(() => import('./stamp/StampTool')),
  },
  {
    slug: 'watermark',
    name: 'Add watermark',
    description: 'Mark pages CONFIDENTIAL, DRAFT or COPY, or with your own text or logo.',
    keywords: 'watermark confidential draft copy logo background text',
    group: 'Edit & Sign',
    released: true,
    icon: 'M5 3h14v18H5zM8 16l8-8M8 12l4-4M12 16l4-4',
    Component: lazy(() => import('./watermark/WatermarkTool')),
  },
  {
    slug: 'page-numbers',
    name: 'Page numbers',
    description: 'Add page numbers, headers and footers.',
    keywords: 'number numbering pagination header footer page of total',
    group: 'Edit & Sign',
    released: true,
    icon: 'M5 3h14v18H5zM8 7h8M10 17h4',
    Component: lazy(() => import('./page-numbers/PageNumbersTool')),
  },
  {
    slug: 'fill-forms',
    name: 'Fill forms',
    description: 'Fill in a PDF form, then save it editable or flattened.',
    keywords: 'form fill fillable field checkbox application acroform flatten',
    group: 'Edit & Sign',
    released: true,
    icon: 'M4 4h16v16H4zM8 9h8M8 13h3M14 14l1.5 1.5 3-3',
    Component: lazy(() => import('./fill-forms/FillFormTool')),
  },
  {
    slug: 'images-to-pdf',
    name: 'Images to PDF',
    description: 'Turn JPG or PNG images into a PDF, one image per page.',
    keywords: 'jpg jpeg png photo picture scan convert image',
    group: 'Convert',
    released: true,
    icon: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01',
    Component: lazy(() => import('./images/ImagesTool')),
  },
  {
    slug: 'pdf-to-images',
    name: 'PDF to images',
    description: 'Save PDF pages as PNG or JPG images.',
    keywords: 'jpg jpeg png picture export convert image screenshot',
    group: 'Convert',
    released: true,
    icon: 'M4 3h10v13H4zM9 16v5h11V9h-6M9 20l4-4 3 3 2-2 2 2',
    Component: lazy(() => import('./pdf-images/PdfImagesTool')),
  },
  {
    slug: 'office-to-pdf',
    name: 'Office to PDF',
    description: 'Turn a Word, Excel or PowerPoint file into a PDF.',
    keywords: 'word excel powerpoint docx xlsx pptx document spreadsheet slides presentation convert',
    group: 'Convert',
    released: true,
    icon: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4',
    Component: lazy(() => import('./office/OfficeTool')),
  },
  {
    slug: 'ocr',
    name: 'Make scans searchable',
    description: 'Recognize the text in a scanned PDF (OCR), so you can search and copy it.',
    keywords: 'ocr text recognition recognise scanner searchable copy select read extract',
    group: 'Convert',
    released: true,
    icon: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9h8M8 12h8M8 15h5',
    Component: lazy(() => import('./ocr/OcrTool')),
  },
  {
    slug: 'protect',
    name: 'Protect PDF',
    description: 'Add a password, so only people who know it can open the PDF.',
    keywords: 'password protect lock encrypt secure security private confidential',
    group: 'Optimize & Secure',
    released: true,
    icon: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3M12 14.5v2',
    Component: lazy(() => import('./password/ProtectTool')),
  },
  {
    slug: 'unlock',
    name: 'Unlock PDF',
    description: 'Remove the password from a PDF you can open.',
    keywords: 'password unlock remove decrypt open restrictions',
    group: 'Optimize & Secure',
    released: true,
    icon: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2M12 14.5v2',
    Component: lazy(() => import('./password/UnlockTool')),
  },
  {
    slug: 'compress',
    name: 'Compress PDF',
    description: 'Make a PDF smaller, with or without lowering picture quality.',
    keywords: 'compress reduce size smaller shrink optimize email',
    group: 'Optimize & Secure',
    released: true,
    icon: 'M12 3v6M9 6l3 3 3-3M12 21v-6M9 18l3-3 3 3M4 12h16',
    Component: lazy(() => import('./compress/CompressTool')),
  },
]

/** Development only: unreleased tools are reachable at /__dev/<slug> for testing, never listed. */
export const PREVIEW_TOOLS = TOOLS.filter((t) => !t.released)

export const RELEASED_TOOLS = TOOLS.filter((t) => t.released)

export function searchTools(query: string, tools = RELEASED_TOOLS): Tool[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return tools.filter((t) => {
    const text = `${t.name} ${t.description} ${t.keywords} ${t.group}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
}
