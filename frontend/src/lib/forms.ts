/**
 * Fillable PDF forms: reading fields (pdf.js), checking values, and saving them (pdf-lib).
 * pdf-lib's own setters are bypassed where they lose information; see the notes below.
 */
import {
  concatTransformationMatrix, drawObject, PDFArray, PDFBool, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFHexString, PDFName, PDFNumber,
  PDFOptionList, PDFRadioGroup, PDFRef, PDFStream, PDFString, PDFTextField, popGraphicsState, pushGraphicsState, StandardFonts, type PDFFont,
} from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { geometryOf, type MarkRect } from './geometry'
import { missingChars, subsetSafeFontkit } from './marks'

/**
 * text, dropdown: the text or option value. checkbox, radio: the chosen box's own value, '' when none.
 * list: chosen option values.
 */
export type FieldValue = string | string[]
export type FieldKind = 'text' | 'checkbox' | 'radio' | 'dropdown' | 'list' | 'unsupported'

export type FormWidget = { page: number; rect: MarkRect; /** checkbox, radio: the value this box stands for. */ on: string }

export type FormField = {
  name: string
  /**
   * The form author's description if there is one, otherwise the field name.
   * ponytail: pdf.js only gives descriptions stored on the box itself, so a group (radio buttons) whose
   * description is on the parent shows its field name; read /TU with pdf-lib if real forms need it.
   */
  label: string
  kind: FieldKind
  value: FieldValue
  required: boolean
  readOnly: boolean
  multiline: boolean
  /** One box per character. */
  comb: boolean
  maxLength: number | null
  options: { value: string; label: string }[]
  /** dropdown: also accepts text that is not an option. */
  editable: boolean
  multiSelect: boolean
  /** The form's own text size in points; 0 = automatic. */
  fontSize: number
  align: 'left' | 'center' | 'right'
  widgets: FormWidget[]
}

/** The parts of a pdf.js widget annotation used here. */
type Widget = {
  subtype: string; fieldType?: string; fieldName?: string; alternativeText?: string; fieldValue?: unknown; fieldFlags?: number; rect: number[]
  required?: boolean; readOnly?: boolean; multiLine?: boolean; comb?: boolean; maxLen?: number; checkBox?: boolean; radioButton?: boolean
  hidden?: boolean; exportValue?: string; buttonValue?: string | null; combo?: boolean; multiSelect?: boolean; defaultAppearanceData?: { fontSize?: number }; textAlignment?: number | null; options?: { exportValue: string; displayValue: string }[]
}

// Field flags (ISO 32000, 12.7.4), as bit masks
const [PASSWORD, FILE_SELECT, COMBO_EDIT] = [1 << 13, 1 << 20, 1 << 18]

function kindOf(w: Widget): FieldKind {
  if (w.fieldType === 'Tx') return (w.fieldFlags ?? 0) & (PASSWORD | FILE_SELECT) ? 'unsupported' : 'text'
  if (w.fieldType === 'Btn') return w.checkBox ? 'checkbox' : w.radioButton ? 'radio' : 'unsupported'
  if (w.fieldType === 'Ch') return w.combo ? 'dropdown' : 'list'
  return 'unsupported' // signatures and unknown types
}

/** All visible fields, in page order. Fields that share a name are one field with several boxes. */
export async function readFields(pdf: PDFDocumentProxy): Promise<FormField[]> {
  const fields = new Map<string, FormField>()
  for (let i = 0; i < pdf.numPages; i++) {
    const page = await pdf.getPage(i + 1)
    const turned = geometryOf(page.view, page.rotate).rotation % 180 !== 0
    for (const w of (await page.getAnnotations({ intent: 'display' })) as Widget[]) {
      if (w.subtype !== 'Widget' || !w.fieldName || w.hidden) continue
      const kind = kindOf(w)
      const [x0, y0, x1, y1] = w.rect
      const [fw, fh] = [Math.abs(x1 - x0), Math.abs(y1 - y0)]
      // A checkbox without drawn states: pdf-lib will draw them as "Yes".
      const on = kind === 'checkbox' ? w.exportValue || 'Yes' : (kind === 'radio' && w.buttonValue) || ''
      const widget = { page: i, rect: { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: turned ? fh : fw, h: turned ? fw : fh }, on }
      const known = fields.get(w.fieldName)
      if (known) {
        known.widgets.push(widget)
        // Checkboxes that share a name: whichever box is ticked holds the value.
        if (known.kind === 'checkbox' && !known.value && on && w.fieldValue === on) known.value = on
        continue
      }
      const list = (Array.isArray(w.fieldValue) ? w.fieldValue : w.fieldValue ? [w.fieldValue] : []).map(String)
      fields.set(w.fieldName, {
        name: w.fieldName,
        label: w.alternativeText?.trim() || w.fieldName,
        kind,
        value: kind === 'list' ? list : kind === 'checkbox' || kind === 'radio' ? (list[0] && list[0] !== 'Off' && (kind === 'radio' || list[0] === on) ? list[0] : '') : (list[0] ?? ''),
        required: !!w.required,
        readOnly: !!w.readOnly,
        multiline: !!w.multiLine,
        comb: !!w.comb,
        maxLength: w.maxLen && w.maxLen > 0 ? w.maxLen : null,
        options: (w.options ?? []).map((o) => ({ value: o.exportValue, label: o.displayValue })),
        editable: !!w.combo && !!((w.fieldFlags ?? 0) & COMBO_EDIT),
        multiSelect: !!w.multiSelect,
        fontSize: Math.abs(w.defaultAppearanceData?.fontSize ?? 0),
        align: (['left', 'center', 'right'] as const)[w.textAlignment ?? 0] ?? 'left',
        widgets: [widget],
      })
    }
  }
  for (const f of fields.values()) {
    // A radio button without a drawn "on" state can't be told apart from the others.
    if (f.kind === 'radio' && f.widgets.some((w) => !w.on)) f.kind = 'unsupported'
  }
  return [...fields.values()]
}

export type FieldProblem = { name: string; message: string; /** false: a warning; the form can still be saved. */ blocking: boolean }

/** Checks a value before saving. `font` is the fallback font for characters outside the standard form font. */
export function checkField(field: FormField, value: FieldValue, font: Uint8Array): FieldProblem | null {
  if (field.readOnly || field.kind === 'unsupported') return null
  const problem = (message: string, blocking = true) => ({ name: field.name, message, blocking })
  const values = (Array.isArray(value) ? value : [value]).filter((v) => v.trim())
  if (!values.length) return field.required ? problem('This field is required.', false) : null
  if (field.kind === 'text') {
    const [text] = values
    if (field.maxLength !== null && text.length > field.maxLength) return problem(`Use ${field.maxLength} characters or fewer. This has ${text.length}.`)
  } else {
    const allowed = field.kind === 'checkbox' || field.kind === 'radio' ? field.widgets.map((w) => w.on) : field.options.map((o) => o.value)
    if (!field.editable && !values.every((v) => allowed.includes(v))) return problem('Choose one of the listed options.')
    if (values.length > 1 && !field.multiSelect) return problem('Choose only one option.')
  }
  if (field.kind === 'text' || field.editable) {
    const missing = missingChars(font, values.join(''))
    if (missing.length) return problem(`These characters can't be saved: ${missing.join(' ')}.`)
  }
  return null
}

/** What the user should know about this file's form, and whether it can be filled at all. */
export function formNotes(features: { signed: boolean; xfa: boolean }, fields: FormField[]): { blocked: string | null; notes: string[] } {
  if (!fields.some((f) => f.kind !== 'unsupported')) {
    return {
      blocked: features.xfa
        ? "This is an Adobe XFA form, which this tool can't fill. Fill it in Adobe Acrobat Reader, or ask the sender for a standard PDF form."
        : 'This PDF has no fillable fields. To write on it, use Add signature or Add stamp.',
      notes: [],
    }
  }
  const notes: string[] = []
  if (features.signed) notes.push('Digitally signed. Filling the form changes the file, so that digital signature will no longer verify.')
  if (features.xfa) notes.push('Also contains an Adobe XFA version of the form. The saved copy keeps only the standard form.')
  const unsupported = fields.filter((f) => f.kind === 'unsupported').length
  if (unsupported) notes.push(`${unsupported} ${unsupported === 1 ? "field can't" : "fields can't"} be filled here (signature, button, password or file fields).`)
  notes.push("Automatic calculations and other form scripts don't run here. Check totals yourself.")
  return { blocked: null, notes }
}

const N = (s: string) => PDFName.of(s)

/** The widget's drawn appearance: one stream, or one per state (checkbox, radio). */
const normalAppearance = (widget: PDFDict) => widget.lookupMaybe(N('AP'), PDFDict)?.lookup(N('N'))

/**
 * Ticks the boxes whose own value is `value` and clears the rest, keeping the form's own tick marks.
 * pdf-lib's check() only knows the first box of a group. A box's value is its entry in /Opt, or else
 * the name of its "on" state (the same rule pdf.js reads by). False if a box has no drawn states.
 */
function setButton(field: PDFCheckBox | PDFRadioGroup, value: string): boolean {
  const opt = field.acroField.getExportValues()
  const boxes = field.acroField.getWidgets().map(({ dict }, i) => {
    const states = normalAppearance(dict)
    const on = states instanceof PDFDict ? states.keys().find((k) => k !== N('Off')) : undefined
    return { dict, on, value: opt?.[i]?.decodeText() ?? on?.decodeText() }
  })
  if (boxes.some((b) => !b.on)) return false
  const chosen = (value && boxes.find((b) => b.value === value)?.on) || N('Off')
  for (const b of boxes) b.dict.set(N('AS'), b.on === chosen ? chosen : N('Off'))
  field.acroField.dict.set(N('V'), chosen)
  return true
}

/**
 * Returns a copy of the PDF with the values filled in. The original bytes are not changed.
 * `values`: only the fields to change. `font`: used when a value has characters outside the standard
 * form font (Helvetica has no ₱). `flatten`: turns every field into ordinary page content.
 * ponytail: filled text is drawn in Helvetica or `font`, not the form's own font; use the form's font if offices ask for it.
 */
export async function fillForm(bytes: Uint8Array, values: Record<string, FieldValue>, { font, flatten }: { font: Uint8Array; flatten: boolean }): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  doc.registerFontkit(subsetSafeFontkit)
  // Also drops XFA data, which would otherwise show the old values in Adobe software.
  const form = doc.getForm()
  const acro = form.acroForm.dict
  const redrawAll = acro.lookup(N('NeedAppearances')) === PDFBool.True

  const helvetica = await doc.embedFont(StandardFonts.Helvetica)
  let fallback: PDFFont | null = null
  const used = new Set<PDFFont>()
  const fontFor = async (text: string) => {
    let f = helvetica
    try {
      for (const line of text.split(/\r\n|\r|\n/)) helvetica.encodeText(line)
    } catch {
      // The editable copy gets the whole font, so the field can still be edited later.
      f = fallback ??= await doc.embedFont(font, { subset: flatten })
    }
    used.add(f)
    return f
  }

  const names = new Set(Object.keys(values))
  for (const field of form.getFields()) {
    const name = field.getName()
    const change = names.has(name) ? values[name] : undefined
    const list = change === undefined ? [] : Array.isArray(change) ? change : change ? [change] : []

    if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
      if (change === undefined) continue
      if (!setButton(field, list[0] ?? '') && field instanceof PDFCheckBox) {
        field.updateAppearances() // draws the missing states
        setButton(field, list[0] ?? '')
      }
      continue
    }

    if (field instanceof PDFTextField) {
      if (change !== undefined) {
        // Rich text keeps a second, formatted copy of the old value.
        field.disableRichFormatting()
        field.acroField.dict.delete(N('RV'))
        field.setText((list[0] ?? '').replace(/\t/g, ' ') || undefined)
      } else if (!needsDrawing(field, redrawAll)) continue
      const text = field.getText() ?? ''
      drawValue(field, text, await fontFor(text), acro)
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      if (change === undefined && !needsDrawing(field, redrawAll)) continue
      const options = field.acroField.getOptions().map((o) => ({ value: o.value.decodeText(), label: (o.display ?? o.value).decodeText() }))
      const chosen = change !== undefined ? list : field.acroField.getValues().map((v) => v.decodeText())
      const labels = chosen.map((v) => options.find((o) => o.value === v)?.label ?? v)
      // pdf-lib draws and stores labels. Draw with the labels, then store the options' real values.
      if (labels.length) field.select(labels)
      else field.clear()
      drawValue(field, labels[0] ?? '', await fontFor([...labels, ...options.map((o) => o.label)].join('')), acro)
      const stored = chosen.map((v) => PDFHexString.fromText(v))
      if (stored.length) field.acroField.dict.set(N('V'), stored.length === 1 ? stored[0] : doc.context.obj(stored))
      const at = chosen.map((v) => options.findIndex((o) => o.value === v)).filter((i) => i >= 0).sort((a, b) => a - b)
      if (field instanceof PDFOptionList && at.length) field.acroField.dict.set(N('I'), doc.context.obj(at))
      else field.acroField.dict.delete(N('I'))
    }
    names.delete(name)
  }

  acro.delete(N('NeedAppearances')) // everything is drawn now
  // Adobe "usage rights" no longer match a changed file, and Acrobat would show an error on opening it.
  doc.catalog.lookupMaybe(N('Perms'), PDFDict)?.delete(N('UR3'))

  if (flatten) flattenFields(doc)
  else {
    // The fields' appearance settings name these fonts; list them so other programs can edit the fields.
    let resources = acro.lookupMaybe(N('DR'), PDFDict)
    if (!resources) acro.set(N('DR'), (resources = doc.context.obj({})))
    let fonts = resources.lookupMaybe(N('Font'), PDFDict)
    if (!fonts) resources.set(N('Font'), (fonts = doc.context.obj({})))
    for (const f of used) fonts.set(N(f.name), f.ref)
  }

  // Not updateFieldAppearances: it would redraw with Helvetica and fail on ₱.
  const out = await doc.save({ updateFieldAppearances: false })
  const check = await PDFDocument.load(out, { updateMetadata: false })
  if (check.getPageCount() !== doc.getPageCount()) throw new Error('The new PDF failed a final check. Try again.')
  return out
}

const FONT_SIZE = /(\/[^\s/]+\s+)(-?[\d.]+)(\s+Tf)/

/**
 * Draws a text, dropdown or list field in the form's own text size, made smaller only if the text would be
 * cut off. Alone, pdf-lib enlarges "auto" multi-line text to fill the box, cuts off long text in a fixed
 * size, and then stores the size it used, so an "auto" field would stop adjusting the next time it is filled.
 */
function drawValue(field: PDFTextField | PDFDropdown | PDFOptionList, text: string, font: PDFFont, acro: PDFDict) {
  const tall = field instanceof PDFOptionList || (field instanceof PDFTextField && field.isMultiline())
  const boxes = field.acroField.getWidgets().map((widget) => {
    // Text settings: on the box, else its field or a parent, else the form's default
    let from: PDFDict | undefined = widget.dict
    while (from && !from.has(N('DA'))) from = from.lookupMaybe(N('Parent'), PDFDict)
    const found = (from ?? acro).lookup(N('DA'))
    let da = found instanceof PDFString || found instanceof PDFHexString ? found.decodeText() : ''
    if (!FONT_SIZE.test(da)) da = `/Helv 0 Tf ${da || '0 g'}`
    const setSize = (size: number) => {
      const now = widget.getDefaultAppearance() ?? da
      widget.setDefaultAppearance(now.replace(FONT_SIZE, `$1${size}$3`))
    }
    widget.setDefaultAppearance(da)
    const size = Math.abs(Number(da.match(FONT_SIZE)![2])) || 0
    setSize(0)
    return { widget, size, setSize }
  })
  field.updateAppearances(font) // at the largest size that fits
  for (const { widget, size, setSize } of boxes) {
    const fits = Number(widget.getDefaultAppearance()!.match(FONT_SIZE)![2])
    const { width, height } = widget.getRectangle()
    const turned = (widget.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180 !== 0
    const room = (turned ? height : width) - 2 * ((widget.getBorderStyle()?.getWidth() ?? 0) + 1)
    // A list scrolls, and one line in its own size only needs the width
    const keep = size && (field instanceof PDFOptionList || (!tall && font.widthOfTextAtSize(text.replace(/[\r\n]+/g, ' '), size) < room))
    // pdf-lib lets one-box-per-character text touch the top and bottom of the box
    const auto = tall ? 12 : field instanceof PDFTextField && field.isCombed() ? (turned ? width : height) * 0.75 : Infinity
    setSize(keep ? size : Math.min(fits, size || auto))
  }
  field.updateAppearances(font)
  for (const { size, setSize } of boxes) setSize(size)
}

/** Has a value but nothing drawn for it (or the file says drawings are out of date). */
function needsDrawing(field: PDFTextField | PDFDropdown | PDFOptionList, redrawAll: boolean): boolean {
  if (!field.acroField.dict.has(N('V')) && !field.acroField.V()) return false
  return redrawAll || field.acroField.getWidgets().some((w) => !(normalAppearance(w.dict) instanceof PDFStream))
}

/**
 * Draws every visible field's appearance onto its page and removes the form. Replaces pdf-lib's
 * flatten(), which draws hidden fields, fails on fields without an appearance, and ignores the
 * appearance's own box and matrix (ISO 32000, 12.5.5).
 */
function flattenFields(doc: PDFDocument) {
  const gone: PDFRef[] = []
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(N('Annots'), PDFArray)
    if (!annots) continue
    const keep = doc.context.obj([]) as PDFArray
    for (let i = 0; i < annots.size(); i++) {
      const [entry, dict] = [annots.get(i), annots.lookup(i)]
      if (!(dict instanceof PDFDict) || dict.lookup(N('Subtype')) !== N('Widget')) {
        keep.push(entry)
        continue
      }
      if (entry instanceof PDFRef) gone.push(entry)
      const flags = dict.lookupMaybe(N('F'), PDFNumber)?.asNumber() ?? 0
      if (flags & (2 | 32)) continue // hidden, not viewable

      let holder = dict.lookupMaybe(N('AP'), PDFDict)
      let key = N('N')
      if (holder?.lookup(key) instanceof PDFDict) {
        holder = holder.lookup(key, PDFDict)
        key = (dict.lookup(N('AS')) as PDFName | undefined) ?? N('Off')
      }
      const [ref, stream] = [holder?.get(key), holder?.lookup(key)]
      const rect = dict.lookupMaybe(N('Rect'), PDFArray)
      if (!(ref instanceof PDFRef) || !(stream instanceof PDFStream) || !rect) continue
      const nums = (a: PDFArray) => a.asArray().map((_, j) => a.lookup(j, PDFNumber).asNumber())
      const [rx0, ry0, rx1, ry1] = nums(rect)
      const box = stream.dict.lookupMaybe(N('BBox'), PDFArray)
      const [bx0, by0, bx1, by1] = box ? nums(box) : [0, 0, Math.abs(rx1 - rx0), Math.abs(ry1 - ry0)]
      const matrix = stream.dict.lookupMaybe(N('Matrix'), PDFArray)
      const [a, b, c, d, e, f] = matrix ? nums(matrix) : [1, 0, 0, 1, 0, 0]
      const corners = [[bx0, by0], [bx1, by0], [bx0, by1], [bx1, by1]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f])
      const [xs, ys] = [corners.map((p) => p[0]), corners.map((p) => p[1])]
      const [w, h] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]
      if (!w || !h) continue
      const [sx, sy] = [Math.abs(rx1 - rx0) / w, Math.abs(ry1 - ry0) / h]
      stream.dict.set(N('Type'), N('XObject'))
      stream.dict.set(N('Subtype'), N('Form'))
      const name = page.node.newXObject('Field', ref)
      page.pushOperators(
        pushGraphicsState(),
        concatTransformationMatrix(sx, 0, 0, sy, Math.min(rx0, rx1) - Math.min(...xs) * sx, Math.min(ry0, ry1) - Math.min(...ys) * sy),
        drawObject(name),
        popGraphicsState(),
      )
    }
    if (keep.size()) page.node.set(N('Annots'), keep)
    else page.node.delete(N('Annots'))
  }
  // Remove the field objects too, so hidden values don't stay inside the file.
  for (const [, ref] of doc.getForm().acroForm.getAllFields()) gone.push(ref)
  doc.catalog.delete(N('AcroForm'))
  for (const ref of gone) doc.context.delete(ref)
}

